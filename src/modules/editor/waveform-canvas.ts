import { clamp } from '../../core/format';

export interface WaveformState {
  peaks: number[];
  duration: number;
  startSec: number;
  endSec: number;
  playheadSec: number;
  fadeInSec: number;
  fadeOutSec: number;
}

export interface WaveformCallbacks {
  onTrimChange: (startSec: number, endSec: number, commit: boolean) => void;
  onSeek: (sec: number) => void;
}

export class WaveformCanvasView {
  private canvas: HTMLCanvasElement;
  private callbacks: WaveformCallbacks;
  private state: WaveformState = {
    peaks: [],
    duration: 0,
    startSec: 0,
    endSec: 0,
    playheadSec: 0,
    fadeInSec: 0,
    fadeOutSec: 0,
  };
  private dragTarget: 'start' | 'end' | 'seek' | null = null;
  private ro: ResizeObserver;

  constructor(canvas: HTMLCanvasElement, callbacks: WaveformCallbacks) {
    this.canvas = canvas;
    this.callbacks = callbacks;

    this.ro = new ResizeObserver(() => this.render());
    this.ro.observe(canvas);

    canvas.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    canvas.addEventListener('pointermove', (e) => this.onPointerMove(e));
    canvas.addEventListener('pointerup', (e) => this.onPointerUp(e));
    canvas.addEventListener('pointercancel', (e) => this.onPointerUp(e));
  }

  update(next: Partial<WaveformState>): void {
    Object.assign(this.state, next);
    this.render();
  }

  private xToSec(clientX: number): number {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || this.state.duration <= 0) return 0;
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
    return ratio * this.state.duration;
  }

  private onPointerDown(e: PointerEvent): void {
    if (this.state.duration <= 0) return;
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const startX = (this.state.startSec / this.state.duration) * rect.width;
    const endX = (this.state.endSec / this.state.duration) * rect.width;

    const hitRadius = 18;
    const distStart = Math.abs(x - startX);
    const distEnd = Math.abs(x - endX);

    if (distStart <= hitRadius && distStart <= distEnd) {
      this.dragTarget = 'start';
    } else if (distEnd <= hitRadius) {
      this.dragTarget = 'end';
    } else {
      this.dragTarget = 'seek';
      const sec = clamp(this.xToSec(e.clientX), this.state.startSec, this.state.endSec);
      this.callbacks.onSeek(sec);
    }

    this.canvas.setPointerCapture(e.pointerId);
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.dragTarget || this.state.duration <= 0) return;
    const sec = this.xToSec(e.clientX);
    const minLen = Math.min(0.5, this.state.duration);

    if (this.dragTarget === 'start') {
      const nextStart = clamp(sec, 0, Math.max(0, this.state.endSec - minLen));
      this.callbacks.onTrimChange(nextStart, this.state.endSec, false);
    } else if (this.dragTarget === 'end') {
      const nextEnd = clamp(sec, Math.min(this.state.duration, this.state.startSec + minLen), this.state.duration);
      this.callbacks.onTrimChange(this.state.startSec, nextEnd, false);
    } else if (this.dragTarget === 'seek') {
      this.callbacks.onSeek(clamp(sec, this.state.startSec, this.state.endSec));
    }
  }

  private onPointerUp(e: PointerEvent): void {
    if (!this.dragTarget) return;
    const wasTrim = this.dragTarget === 'start' || this.dragTarget === 'end';
    this.dragTarget = null;
    if (this.canvas.hasPointerCapture(e.pointerId)) {
      this.canvas.releasePointerCapture(e.pointerId);
    }
    if (wasTrim) {
      this.callbacks.onTrimChange(this.state.startSec, this.state.endSec, true);
    }
  }

  render(): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(rect.width * dpr);
    const h = Math.round(rect.height * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;

    const styles = getComputedStyle(document.documentElement);
    const ink = styles.getPropertyValue('--bh-ink').trim() || '#111111';
    const muted = styles.getPropertyValue('--bh-muted').trim() || '#666666';

    ctx.clearRect(0, 0, w, h);

    // Subtle geometric centerline
    const midY = h / 2;
    ctx.strokeStyle = muted;
    ctx.globalAlpha = 0.25;
    ctx.lineWidth = 1 * dpr;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(w, midY);
    ctx.stroke();
    ctx.globalAlpha = 1;

    const { peaks, duration, startSec, endSec, playheadSec, fadeInSec, fadeOutSec } = this.state;
    if (peaks.length === 0 || duration <= 0) {
      // Decorative Bauhaus empty state bars
      const count = 48;
      const step = w / count;
      for (let i = 0; i < count; i++) {
        const amp = 0.14 + 0.28 * Math.abs(Math.sin(i * 0.42));
        const bh = amp * h * 0.7;
        ctx.fillStyle = i % 3 === 0 ? '#1D4ED8' : i % 3 === 1 ? '#D62828' : '#F2B705';
        ctx.globalAlpha = 0.35;
        ctx.fillRect(i * step + step * 0.2, midY - bh / 2, Math.max(2 * dpr, step * 0.55), bh);
      }
      ctx.globalAlpha = 1;
      return;
    }

    const startRatio = clamp(startSec / duration, 0, 1);
    const endRatio = clamp(endSec / duration, 0, 1);
    const startX = startRatio * w;
    const endX = endRatio * w;

    // Active trim region highlight (Bauhaus Yellow tint)
    ctx.fillStyle = 'rgba(242, 183, 5, 0.22)';
    ctx.fillRect(startX, 0, Math.max(0, endX - startX), h);

    // Draw 180 geometric bars
    const barCount = peaks.length;
    const step = w / barCount;
    const barW = Math.max(1.5 * dpr, step * 0.68);
    const maxBarH = h * 0.78;

    for (let i = 0; i < barCount; i++) {
      const ratio = (i + 0.5) / barCount;
      const inside = ratio >= startRatio && ratio <= endRatio;
      const bh = Math.max(4 * dpr, peaks[i] * maxBarH);
      const x = i * step + (step - barW) / 2;

      if (inside) {
        ctx.fillStyle = ratio < (startRatio + endRatio) / 2 ? '#1D4ED8' : '#111111';
        if (ink === '#F6F3EA' && ratio >= (startRatio + endRatio) / 2) {
          ctx.fillStyle = '#F6F3EA';
        }
        ctx.globalAlpha = 0.95;
      } else {
        ctx.fillStyle = muted;
        ctx.globalAlpha = 0.28;
      }
      ctx.fillRect(x, midY - bh / 2, barW, bh);
    }
    ctx.globalAlpha = 1;

    // Fade-in & fade-out geometric triangles
    if (fadeInSec > 0.01) {
      const fiW = clamp((fadeInSec / duration) * w, 0, (endX - startX) / 2);
      ctx.fillStyle = 'rgba(29, 78, 216, 0.25)';
      ctx.beginPath();
      ctx.moveTo(startX, h);
      ctx.lineTo(startX, 0);
      ctx.lineTo(startX + fiW, 0);
      ctx.closePath();
      ctx.fill();
    }
    if (fadeOutSec > 0.01) {
      const foW = clamp((fadeOutSec / duration) * w, 0, (endX - startX) / 2);
      ctx.fillStyle = 'rgba(214, 40, 40, 0.25)';
      ctx.beginPath();
      ctx.moveTo(endX, h);
      ctx.lineTo(endX, 0);
      ctx.lineTo(endX - foW, 0);
      ctx.closePath();
      ctx.fill();
    }

    // Dimmed masks outside trim selection
    ctx.fillStyle = 'rgba(17, 17, 17, 0.22)';
    ctx.fillRect(0, 0, startX, h);
    ctx.fillRect(endX, 0, Math.max(0, w - endX), h);

    // Start & End Bauhaus trim lines + square handles
    const drawTrimHandle = (x: number, color: string) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 3 * dpr;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();

      const sz = 14 * dpr;
      ctx.fillStyle = color;
      ctx.strokeStyle = '#111111';
      ctx.lineWidth = 2 * dpr;
      ctx.fillRect(clamp(x - sz / 2, 1, w - sz - 1), 4 * dpr, sz, sz);
      ctx.strokeRect(clamp(x - sz / 2, 1, w - sz - 1), 4 * dpr, sz, sz);
    };

    drawTrimHandle(startX, '#1D4ED8');
    drawTrimHandle(endX, '#F2B705');

    // Playhead (Bauhaus Red vertical line + circle cap)
    const playX = clamp((playheadSec / duration) * w, 0, w);
    ctx.strokeStyle = '#D62828';
    ctx.lineWidth = 2.5 * dpr;
    ctx.beginPath();
    ctx.moveTo(playX, 0);
    ctx.lineTo(playX, h);
    ctx.stroke();

    ctx.fillStyle = '#D62828';
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    ctx.arc(playX, h - 11 * dpr, 7 * dpr, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  destroy(): void {
    this.ro.disconnect();
  }
}
