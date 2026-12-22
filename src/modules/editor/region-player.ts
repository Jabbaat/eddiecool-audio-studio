import { clamp } from '../../core/format';

export class RegionPlayer {
  private ctx: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private gainNode: GainNode | null = null;
  private buffer: AudioBuffer | null = null;

  private playing = false;
  private loop = false;
  private startSec = 0;
  private endSec = 0;
  private fadeInSec = 0;
  private fadeOutSec = 0;
  private playheadSec = 0;
  private startedAtCtxTime = 0;
  private startedFromSec = 0;
  private rafId: number | null = null;

  private onTick: (posSec: number, playing: boolean) => void;

  constructor(onTick: (posSec: number, playing: boolean) => void) {
    this.onTick = onTick;
  }

  setBuffer(buffer: AudioBuffer | null): void {
    this.stop();
    this.buffer = buffer;
    this.startSec = 0;
    this.endSec = buffer?.duration ?? 0;
    this.playheadSec = 0;
    this.onTick(0, false);
  }

  setRegion(startSec: number, endSec: number, fadeInSec: number, fadeOutSec: number): void {
    this.startSec = startSec;
    this.endSec = endSec;
    this.fadeInSec = fadeInSec;
    this.fadeOutSec = fadeOutSec;
    if (this.playheadSec < startSec || this.playheadSec > endSec) {
      this.playheadSec = startSec;
      if (this.playing) {
        this.startInternal(this.startSec);
      } else {
        this.onTick(this.playheadSec, false);
      }
    }
  }

  setLoop(loop: boolean): void {
    this.loop = loop;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  getPlayhead(): number {
    return this.playheadSec;
  }

  seek(sec: number): void {
    this.playheadSec = clamp(sec, this.startSec, this.endSec);
    if (this.playing) {
      this.startInternal(this.playheadSec);
    } else {
      this.onTick(this.playheadSec, false);
    }
  }

  play(): void {
    if (!this.buffer || this.endSec <= this.startSec) return;
    // True resume from current playhead (fixes Kotlin bug where play always jumped back to startSec!)
    const resumeAt =
      this.playheadSec >= this.startSec && this.playheadSec < this.endSec - 0.03
        ? this.playheadSec
        : this.startSec;
    this.startInternal(resumeAt);
  }

  pause(): void {
    if (!this.playing) return;
    if (this.ctx) {
      const elapsed = this.ctx.currentTime - this.startedAtCtxTime;
      this.playheadSec = clamp(this.startedFromSec + elapsed, this.startSec, this.endSec);
    }
    this.stopNodesOnly();
    this.playing = false;
    this.onTick(this.playheadSec, false);
  }

  stop(): void {
    this.stopNodesOnly();
    this.playing = false;
    this.playheadSec = this.startSec;
    this.onTick(this.playheadSec, false);
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctor();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private startInternal(fromSec: number): void {
    if (!this.buffer) return;
    this.stopNodesOnly();

    const ctx = this.ensureContext();
    const duration = Math.max(0.02, this.endSec - fromSec);
    const src = ctx.createBufferSource();
    src.buffer = this.buffer;

    const gain = ctx.createGain();
    const now = ctx.currentTime;
    const clipLen = Math.max(0.05, this.endSec - this.startSec);
    const safeIn = Math.min(Math.max(0, this.fadeInSec), clipLen / 2);
    const safeOut = Math.min(Math.max(0, this.fadeOutSec), clipLen / 2);

    // Apply live Web Audio fade-in / fade-out envelope
    const offsetInClip = fromSec - this.startSec;
    if (safeIn > 0.01 && offsetInClip < safeIn) {
      const startGain = clamp(offsetInClip / safeIn, 0.001, 1);
      gain.gain.setValueAtTime(startGain, now);
      gain.gain.linearRampToValueAtTime(1, now + (safeIn - offsetInClip));
    } else {
      gain.gain.setValueAtTime(1, now);
    }

    if (safeOut > 0.01) {
      const fadeOutAt = this.endSec - safeOut;
      if (fromSec < fadeOutAt) {
        gain.gain.setValueAtTime(1, now + (fadeOutAt - fromSec));
        gain.gain.linearRampToValueAtTime(0.001, now + duration);
      } else {
        const remRatio = clamp((this.endSec - fromSec) / safeOut, 0.001, 1);
        gain.gain.setValueAtTime(remRatio, now);
        gain.gain.linearRampToValueAtTime(0.001, now + duration);
      }
    }

    src.connect(gain);
    gain.connect(ctx.destination);

    this.source = src;
    this.gainNode = gain;
    this.startedAtCtxTime = now;
    this.startedFromSec = fromSec;
    this.playheadSec = fromSec;
    this.playing = true;

    src.onended = () => {
      if (this.source !== src) return;
      if (this.loop && this.playing) {
        this.startInternal(this.startSec);
        return;
      }
      this.stop();
    };

    src.start(now, fromSec, duration);
    this.startTicker();
  }

  private startTicker(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    const tick = () => {
      if (!this.playing || !this.ctx) {
        this.rafId = null;
        return;
      }
      const pos = clamp(
        this.startedFromSec + (this.ctx.currentTime - this.startedAtCtxTime),
        this.startSec,
        this.endSec,
      );
      this.playheadSec = pos;
      this.onTick(pos, true);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopNodesOnly(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.source) {
      this.source.onended = null;
      try {
        this.source.stop();
      } catch {
        // ignore
      }
      try {
        this.source.disconnect();
      } catch {
        // ignore
      }
      this.source = null;
    }
    if (this.gainNode) {
      try {
        this.gainNode.disconnect();
      } catch {
        // ignore
      }
      this.gainNode = null;
    }
  }
}
