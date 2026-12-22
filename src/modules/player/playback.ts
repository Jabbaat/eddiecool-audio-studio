import type { AppEventMap, TrackRecord } from '../../core/types';
import type { EventBus } from '../../core/events';
import { getTrackAudio } from '../../core/db';
import { clamp } from '../../core/format';

export type RepeatMode = 'off' | 'all' | 'one';

interface PersistedSettings {
  shuffle: boolean;
  repeat: RepeatMode;
  rate: number;
  vizEnabled: boolean;
  lastTrackId: string | null;
  lastPosition: number;
}

const SETTINGS_KEY = 'eddiecool-studio-player-settings';

function loadSettings(): PersistedSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedSettings>;
      return {
        shuffle: Boolean(parsed.shuffle),
        repeat: parsed.repeat === 'all' || parsed.repeat === 'one' ? parsed.repeat : 'off',
        rate: [0.75, 1, 1.25, 1.5].includes(Number(parsed.rate)) ? Number(parsed.rate) : 1,
        vizEnabled: parsed.vizEnabled !== false,
        lastTrackId: typeof parsed.lastTrackId === 'string' ? parsed.lastTrackId : null,
        lastPosition: Number.isFinite(parsed.lastPosition) ? Number(parsed.lastPosition) : 0,
      };
    }
  } catch {
    // ignore
  }
  return {
    shuffle: false,
    repeat: 'off',
    rate: 1,
    vizEnabled: true,
    lastTrackId: null,
    lastPosition: 0,
  };
}

export class PlaybackController {
  readonly audio = new Audio();
  private bus: EventBus<AppEventMap>;
  private settings: PersistedSettings = loadSettings();

  private trackMap = new Map<string, TrackRecord>();
  private contextQueue: string[] = [];
  private manualQueue: string[] = [];
  private contextIndex = -1;
  private currentTrackId: string | null = null;
  private currentBlobUrl: string | null = null;
  private currentArtUrl: string | null = null;
  private consecutiveErrors = 0;

  // Sleep timer
  private sleepMode: 'off' | 'timer' | 'end' = 'off';
  private sleepEndAt = 0;
  private sleepInterval: number | null = null;

  // Wake lock
  private wakeLock: WakeLockSentinel | null = null;
  private wakeWanted = false;

  // Visualizer
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private freqData: Uint8Array<ArrayBuffer> | null = null;
  private vizCanvas: HTMLCanvasElement | null = null;
  private vizRaf: number | null = null;
  private lastPersistAt = 0;

  private listeners = new Set<() => void>();

  constructor(bus: EventBus<AppEventMap>) {
    this.bus = bus;
    this.audio.preload = 'metadata';
    this.audio.playbackRate = this.settings.rate;

    this.audio.addEventListener('play', () => {
      this.consecutiveErrors = 0;
      this.ensureVisualizerRunning();
      this.emitState();
      this.updateMediaSessionState();
    });

    this.audio.addEventListener('pause', () => {
      this.saveSettings(true);
      this.emitState();
      this.updateMediaSessionState();
    });

    this.audio.addEventListener('timeupdate', () => {
      const now = Date.now();
      if (now - this.lastPersistAt > 5000) {
        this.lastPersistAt = now;
        this.saveSettings(true);
      }
      this.tickSleepEndOfTrack();
      this.emitState();
    });

    this.audio.addEventListener('loadedmetadata', () => {
      this.emitState();
      this.updateMediaSessionPosition();
    });

    this.audio.addEventListener('ended', () => {
      if (this.sleepMode === 'end') {
        this.clearSleepTimer();
        this.audio.volume = 1;
        this.emitState();
        this.bus.emit('toast:show', { message: 'Slaaptimer afgelopen — speler gepauzeerd.', tone: 'info' });
        return;
      }
      if (this.settings.repeat === 'one') {
        this.audio.currentTime = 0;
        void this.audio.play().catch(() => undefined);
        return;
      }
      void this.next(true);
    });

    this.audio.addEventListener('error', () => {
      this.consecutiveErrors += 1;
      const errMsg = this.describeMediaError(this.audio.error);
      this.bus.emit('toast:show', { message: errMsg, tone: 'error' });
      if (this.consecutiveErrors < 5 && this.getUpNextIds().length > 0) {
        void this.next(true);
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        this.saveSettings(true);
      } else if (this.wakeWanted) {
        void this.requestWakeLock();
      }
    });

    window.addEventListener('pagehide', () => this.saveSettings(true));
    this.setupMediaSessionHandlers();
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify(): void {
    for (const fn of this.listeners) fn();
  }

  private emitState(): void {
    this.bus.emit('player:state', {
      track: this.getCurrentTrack(),
      playing: !this.audio.paused && !this.audio.ended,
      currentTime: this.audio.currentTime || 0,
      duration: Number.isFinite(this.audio.duration) ? this.audio.duration : this.getCurrentTrack()?.duration ?? 0,
    });
    this.notify();
  }

  private saveSettings(includePosition = false): void {
    if (includePosition) {
      this.settings.lastTrackId = this.currentTrackId;
      this.settings.lastPosition = Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0;
    }
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings));
    } catch {
      // ignore
    }
  }

  syncTracks(tracks: TrackRecord[]): void {
    this.trackMap.clear();
    for (const t of tracks) this.trackMap.set(t.id, t);

    // Filter out deleted track IDs while preserving user's manual queue!
    this.manualQueue = this.manualQueue.filter((id) => this.trackMap.has(id));
    const validContext = this.contextQueue.filter((id) => this.trackMap.has(id));

    if (validContext.length === 0 && tracks.length > 0) {
      this.contextQueue = tracks.map((t) => t.id);
    } else {
      // Add newly imported tracks to context queue without destroying manualQueue
      const existing = new Set(validContext);
      for (const t of tracks) {
        if (!existing.has(t.id)) validContext.unshift(t.id);
      }
      this.contextQueue = validContext;
    }

    if (this.currentTrackId && !this.trackMap.has(this.currentTrackId)) {
      this.stopAndClear();
    } else if (this.currentTrackId) {
      this.contextIndex = this.contextQueue.indexOf(this.currentTrackId);
    }
    this.notify();
  }

  async restoreLastSession(): Promise<void> {
    if (!this.settings.lastTrackId || !this.trackMap.has(this.settings.lastTrackId)) return;
    await this.loadTrack(this.settings.lastTrackId, false, this.settings.lastPosition);
  }

  getCurrentTrack(): TrackRecord | null {
    return this.currentTrackId ? this.trackMap.get(this.currentTrackId) ?? null : null;
  }

  isPlaying(): boolean {
    return !this.audio.paused && !this.audio.ended;
  }

  getShuffle(): boolean {
    return this.settings.shuffle;
  }

  getRepeat(): RepeatMode {
    return this.settings.repeat;
  }

  getRate(): number {
    return this.settings.rate;
  }

  getVizEnabled(): boolean {
    return this.settings.vizEnabled;
  }

  isWakeLocked(): boolean {
    return this.wakeWanted;
  }

  getSleepBadge(): string {
    if (this.sleepMode === 'off') return '';
    if (this.sleepMode === 'end') return 'Einde';
    const remSec = Math.max(0, Math.ceil((this.sleepEndAt - Date.now()) / 1000));
    if (remSec >= 60) return `${Math.ceil(remSec / 60)}m`;
    return `${remSec}s`;
  }

  getUpNextIds(): string[] {
    const restContext =
      this.contextIndex >= 0
        ? this.contextQueue.slice(this.contextIndex + 1)
        : this.contextQueue.filter((id) => id !== this.currentTrackId);
    return [...this.manualQueue, ...restContext];
  }

  getManualQueueCount(): number {
    return this.manualQueue.length;
  }

  playNext(trackId: string): void {
    if (!this.trackMap.has(trackId)) return;
    this.manualQueue.unshift(trackId);
    this.notify();
  }

  addToQueue(trackId: string): void {
    if (!this.trackMap.has(trackId)) return;
    this.manualQueue.push(trackId);
    this.notify();
  }

  removeFromUpNext(index: number): void {
    if (index < this.manualQueue.length) {
      this.manualQueue.splice(index, 1);
    } else {
      const ctxOffset = index - this.manualQueue.length;
      const targetIdx = this.contextIndex + 1 + ctxOffset;
      if (targetIdx >= 0 && targetIdx < this.contextQueue.length) {
        this.contextQueue.splice(targetIdx, 1);
      }
    }
    this.notify();
  }

  moveUpNextItem(fromIndex: number, toIndex: number): void {
    const combined = this.getUpNextIds();
    if (fromIndex < 0 || fromIndex >= combined.length || toIndex < 0 || toIndex >= combined.length) return;
    const [item] = combined.splice(fromIndex, 1);
    combined.splice(toIndex, 0, item);
    // Keep manual items at front and context items after
    const manualCount = this.manualQueue.length;
    this.manualQueue = combined.slice(0, manualCount);
    const prefix = this.contextIndex >= 0 ? this.contextQueue.slice(0, this.contextIndex + 1) : [];
    this.contextQueue = [...prefix, ...combined.slice(manualCount)];
    this.notify();
  }

  clearManualQueue(): void {
    this.manualQueue = [];
    this.notify();
  }

  async playFromList(trackIds: string[], startTrackId: string, forceShuffle = false): Promise<void> {
    if (trackIds.length === 0) return;
    const valid = trackIds.filter((id) => this.trackMap.has(id));
    if (valid.length === 0) return;

    if (forceShuffle) {
      this.settings.shuffle = true;
      this.saveSettings();
    }

    if (this.settings.shuffle) {
      const others = valid.filter((id) => id !== startTrackId);
      for (let i = others.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [others[i], others[j]] = [others[j], others[i]];
      }
      this.contextQueue = [startTrackId, ...others];
    } else {
      this.contextQueue = [...valid];
    }

    this.contextIndex = Math.max(0, this.contextQueue.indexOf(startTrackId));
    await this.loadTrack(startTrackId, true, 0);
  }

  async loadTrack(trackId: string, autoplay: boolean, seekSec = 0): Promise<void> {
    const track = this.trackMap.get(trackId);
    if (!track) return;
    const blob = await getTrackAudio(trackId);
    if (!blob) {
      this.bus.emit('toast:show', { message: 'Audiobestand ontbreekt in lokale opslag.', tone: 'error' });
      return;
    }

    if (this.currentBlobUrl) URL.revokeObjectURL(this.currentBlobUrl);
    if (this.currentArtUrl) URL.revokeObjectURL(this.currentArtUrl);

    this.currentBlobUrl = URL.createObjectURL(blob);
    this.currentArtUrl = track.artwork ? URL.createObjectURL(track.artwork) : null;
    this.currentTrackId = trackId;
    this.contextIndex = this.contextQueue.indexOf(trackId);

    this.audio.src = this.currentBlobUrl;
    this.audio.playbackRate = this.settings.rate;
    this.audio.volume = 1;

    if (seekSec > 0) {
      this.audio.addEventListener(
        'loadedmetadata',
        () => {
          this.audio.currentTime = clamp(seekSec, 0, Math.max(0, this.audio.duration - 1));
        },
        { once: true },
      );
    }

    this.updateMediaSessionMetadata(track);
    this.saveSettings(true);
    this.emitState();

    if (autoplay) {
      await this.play();
    }
  }

  async play(): Promise<void> {
    if (!this.currentTrackId && this.contextQueue.length > 0) {
      await this.loadTrack(this.contextQueue[0], true, 0);
      return;
    }
    try {
      if (this.audioCtx?.state === 'suspended') {
        await this.audioCtx.resume().catch(() => undefined);
      }
      await this.audio.play();
    } catch {
      this.bus.emit('toast:show', { message: 'Klik op Afspelen om geluid te starten.', tone: 'warn' });
    }
  }

  pause(): void {
    this.audio.pause();
  }

  async togglePlay(): Promise<void> {
    if (this.isPlaying()) this.pause();
    else await this.play();
  }

  seekTo(seconds: number): void {
    const dur = Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
    this.audio.currentTime = clamp(seconds, 0, dur || seconds);
    this.updateMediaSessionPosition();
    this.emitState();
  }

  seekBy(deltaSec: number): void {
    this.seekTo((this.audio.currentTime || 0) + deltaSec);
  }

  async next(fromEnded = false): Promise<void> {
    if (this.manualQueue.length > 0) {
      const nextId = this.manualQueue.shift()!;
      await this.loadTrack(nextId, true, 0);
      return;
    }
    if (this.contextQueue.length === 0) return;

    let nextIdx = this.contextIndex + 1;
    if (nextIdx >= this.contextQueue.length) {
      if (this.settings.repeat === 'all' || !fromEnded) {
        nextIdx = 0;
      } else {
        this.pause();
        return;
      }
    }
    this.contextIndex = nextIdx;
    await this.loadTrack(this.contextQueue[nextIdx], true, 0);
  }

  async prev(): Promise<void> {
    if (this.audio.currentTime > 3) {
      this.seekTo(0);
      return;
    }
    if (this.contextQueue.length === 0) return;
    let prevIdx = this.contextIndex - 1;
    if (prevIdx < 0) prevIdx = this.contextQueue.length - 1;
    this.contextIndex = prevIdx;
    await this.loadTrack(this.contextQueue[prevIdx], true, 0);
  }

  toggleShuffle(): boolean {
    this.settings.shuffle = !this.settings.shuffle;
    const current = this.currentTrackId;
    if (this.settings.shuffle && this.contextQueue.length > 1) {
      const rest = this.contextQueue.filter((id) => id !== current);
      for (let i = rest.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [rest[i], rest[j]] = [rest[j], rest[i]];
      }
      this.contextQueue = current ? [current, ...rest] : rest;
      this.contextIndex = current ? 0 : -1;
    }
    this.saveSettings();
    this.notify();
    return this.settings.shuffle;
  }

  cycleRepeat(): RepeatMode {
    const order: RepeatMode[] = ['off', 'all', 'one'];
    const idx = order.indexOf(this.settings.repeat);
    this.settings.repeat = order[(idx + 1) % order.length];
    this.saveSettings();
    this.notify();
    return this.settings.repeat;
  }

  setRate(rate: number): void {
    this.settings.rate = rate;
    this.audio.playbackRate = rate;
    this.saveSettings();
    this.updateMediaSessionPosition();
    this.notify();
  }

  toggleViz(): boolean {
    this.settings.vizEnabled = !this.settings.vizEnabled;
    this.saveSettings();
    if (this.settings.vizEnabled) this.ensureVisualizerRunning();
    this.notify();
    return this.settings.vizEnabled;
  }

  setSleepTimer(minutes: number | 'end' | 'off'): void {
    this.clearSleepTimer();
    if (minutes === 'off') {
      this.notify();
      return;
    }
    if (minutes === 'end') {
      this.sleepMode = 'end';
      this.notify();
      return;
    }
    this.sleepMode = 'timer';
    this.sleepEndAt = Date.now() + minutes * 60_000;
    this.sleepInterval = window.setInterval(() => {
      const remSec = (this.sleepEndAt - Date.now()) / 1000;
      if (remSec <= 0) {
        this.pause();
        this.audio.volume = 1;
        this.clearSleepTimer();
        this.bus.emit('toast:show', { message: 'Slaaptimer afgelopen — speler gepauzeerd.', tone: 'info' });
        return;
      }
      if (remSec <= 15) {
        const f = clamp(remSec / 15, 0, 1);
        this.audio.volume = f * f;
      }
      this.notify();
    }, 500);
    this.notify();
  }

  private tickSleepEndOfTrack(): void {
    if (this.sleepMode !== 'end') return;
    const dur = this.audio.duration;
    if (!Number.isFinite(dur) || dur <= 0) return;
    const rem = dur - this.audio.currentTime;
    if (rem <= 8) {
      const f = clamp(rem / 8, 0, 1);
      this.audio.volume = f * f;
    } else {
      this.audio.volume = 1;
    }
  }

  clearSleepTimer(): void {
    if (this.sleepInterval !== null) {
      clearInterval(this.sleepInterval);
      this.sleepInterval = null;
    }
    this.sleepMode = 'off';
    this.sleepEndAt = 0;
    this.audio.volume = 1;
  }

  async toggleWakeLock(): Promise<boolean> {
    if (this.wakeWanted) {
      this.wakeWanted = false;
      await this.wakeLock?.release().catch(() => undefined);
      this.wakeLock = null;
      this.notify();
      return false;
    }
    this.wakeWanted = true;
    await this.requestWakeLock();
    this.notify();
    return this.wakeWanted;
  }

  private async requestWakeLock(): Promise<void> {
    try {
      if ('wakeLock' in navigator) {
        this.wakeLock = await navigator.wakeLock.request('screen');
      }
    } catch {
      this.wakeWanted = false;
    }
  }

  attachVisualizerCanvas(canvas: HTMLCanvasElement | null): void {
    this.vizCanvas = canvas;
    if (canvas && this.settings.vizEnabled) {
      this.ensureVisualizerRunning();
    } else if (!canvas && this.vizRaf !== null) {
      cancelAnimationFrame(this.vizRaf);
      this.vizRaf = null;
    }
  }

  private initAudioAnalyser(): void {
    if (this.analyser) return;
    try {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.audioCtx = new Ctor();
      const source = this.audioCtx.createMediaElementSource(this.audio);
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.78;
      source.connect(this.analyser);
      this.analyser.connect(this.audioCtx.destination);
      this.freqData = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
    } catch {
      this.analyser = null;
    }
  }

  private ensureVisualizerRunning(): void {
    if (!this.vizCanvas || !this.settings.vizEnabled) return;
    if (this.isPlaying() && !this.analyser) {
      this.initAudioAnalyser();
    }
    if (this.vizRaf !== null) return;

    const draw = () => {
      if (!this.vizCanvas) {
        this.vizRaf = null;
        return;
      }
      const canvas = this.vizCanvas;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const w = Math.round(rect.width * dpr);
        const h = Math.round(rect.height * dpr);
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, w, h);
          const bars = 24;
          const gap = Math.max(3, Math.round(w / 90));
          const barW = Math.max(4, (w - gap * (bars + 1)) / bars);
          const colors = ['#1D4ED8', '#D62828', '#F2B705'];

          let hasLiveData = false;
          if (this.analyser && this.freqData && this.isPlaying()) {
            this.analyser.getByteFrequencyData(this.freqData);
            hasLiveData = true;
          }

          const t = performance.now() * 0.004;
          for (let i = 0; i < bars; i++) {
            let norm = 0.12;
            if (hasLiveData && this.freqData) {
              const bin = Math.min(this.freqData.length - 1, Math.floor((i / bars) * (this.freqData.length * 0.75)));
              norm = Math.max(0.08, this.freqData[bin] / 255);
            } else if (this.isPlaying()) {
              norm = 0.18 + 0.52 * Math.abs(Math.sin(t + i * 0.45));
            }
            const bh = Math.max(4 * dpr, norm * (h - 8 * dpr));
            const x = gap + i * (barW + gap);
            const y = h - bh;
            ctx.fillStyle = colors[i % colors.length];
            ctx.fillRect(x, y, barW, bh);
          }
        }
      }
      this.vizRaf = requestAnimationFrame(draw);
    };

    this.vizRaf = requestAnimationFrame(draw);
  }

  private stopAndClear(): void {
    this.pause();
    if (this.currentBlobUrl) URL.revokeObjectURL(this.currentBlobUrl);
    if (this.currentArtUrl) URL.revokeObjectURL(this.currentArtUrl);
    this.currentBlobUrl = null;
    this.currentArtUrl = null;
    this.currentTrackId = null;
    this.audio.src = '';
    this.emitState();
  }

  private setupMediaSessionHandlers(): void {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const trySet = (action: MediaSessionAction, handler: MediaSessionActionHandler) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // unsupported action
      }
    };
    trySet('play', () => void this.play());
    trySet('pause', () => this.pause());
    trySet('previoustrack', () => void this.prev());
    trySet('nexttrack', () => void this.next(false));
    trySet('seekbackward', (d) => this.seekBy(-(d.seekOffset ?? 10)));
    trySet('seekforward', (d) => this.seekBy(d.seekOffset ?? 10));
    trySet('seekto', (d) => {
      if (typeof d.seekTime === 'number') this.seekTo(d.seekTime);
    });
  }

  private updateMediaSessionMetadata(track: TrackRecord): void {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: track.album || 'Eddiecool Audio Studio',
      artwork: this.currentArtUrl ? [{ src: this.currentArtUrl, sizes: '512x512', type: 'image/webp' }] : [],
    });
  }

  private updateMediaSessionState(): void {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.playbackState = this.isPlaying() ? 'playing' : 'paused';
    this.updateMediaSessionPosition();
  }

  private updateMediaSessionPosition(): void {
    if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') return;
    const dur = this.audio.duration;
    if (!Number.isFinite(dur) || dur <= 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: dur,
        playbackRate: this.audio.playbackRate || 1,
        position: clamp(this.audio.currentTime || 0, 0, dur),
      });
    } catch {
      // ignore
    }
  }

  private describeMediaError(err: MediaError | null): string {
    if (!err) return 'Afspeelfout opgetreden.';
    switch (err.code) {
      case MediaError.MEDIA_ERR_ABORTED:
        return 'Afspelen is onderbroken.';
      case MediaError.MEDIA_ERR_DECODE:
        return 'Audiobestand is beschadigd of niet te decoderen.';
      case MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED:
        return 'Dit audioformaat wordt niet ondersteund door deze browser.';
      default:
        return 'Onbekende afspeelfout.';
    }
  }
}
