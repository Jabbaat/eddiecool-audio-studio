import type {
  AppEventMap,
  EditorLoadPayload,
  OutputFormatId,
  QualityId,
  TrackRecord,
  TrimSelection,
} from '../../core/types';
import type { EventBus } from '../../core/events';
import { StudioError } from '../../core/errors';
import { getAllTracks, getTrackAudio, saveTrack } from '../../core/db';
import { audioEngine } from '../../core/ffmpeg';
import { MAX_AUDIO_BYTES, OUTPUT_FORMATS, QUALITY_PRESETS, getFormatSpec } from '../../core/formats';
import {
  clamp,
  formatBytes,
  formatPreciseTime,
  isAudioFile,
  newId,
  sanitizeBaseName,
  stripExtension,
} from '../../core/format';
import { decodeAudioForEditor, encodeAudioBufferToWavBlob } from '../../core/waveform';
import { haptic, saveBlobToDevice, shareAudioBlob } from '../../native/device';
import { burstBauhausConfetti, escapeHtml } from '../../ui/dom';
import { WaveformCanvasView } from './waveform-canvas';
import { RegionPlayer } from './region-player';

export function mountEditor(container: HTMLElement, deps: { bus: EventBus<AppEventMap> }): void {
  const { bus } = deps;

  container.innerHTML = `
    <div class="bh-section-header">
      <h2 class="bh-module-title">
        <span class="bh-shape-square" aria-hidden="true"></span>
        <span>Waveform Audio Editor</span>
      </h2>
      <div style="display:flex;gap:0.45rem;flex-wrap:wrap">
        <button type="button" class="bh-btn bh-btn-sm" id="ed-undo" disabled>↶ Undo</button>
        <button type="button" class="bh-btn bh-btn-sm" id="ed-redo" disabled>↷ Redo</button>
        <button type="button" class="bh-btn bh-btn-sm" id="ed-reset" disabled>Reset trim</button>
      </div>
    </div>

    <div style="display:grid;gap:1rem">
      <!-- Bron kiezen: Bibliotheek of Bestand -->
      <section class="bh-card bh-card-accent-yellow" style="display:flex;flex-direction:column;gap:0.8rem">
        <strong class="font-mono-tech">01 // AUDIO LADEN (BIBLIOTHEEK OF BESTAND)</strong>
        <div style="display:grid;gap:0.65rem;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));align-items:end">
          <label style="display:flex;flex-direction:column;gap:0.3rem">
            <span class="font-mono-tech" style="font-size:0.74rem">Kies uit Studio-bibliotheek</span>
            <select id="ed-library-select" class="bh-select">
              <option value="">— Kies een nummer —</option>
            </select>
          </label>
          <div style="display:flex;gap:0.5rem;flex-wrap:wrap">
            <button type="button" class="bh-btn bh-btn-blue" id="ed-load-lib-btn">Laad uit bibliotheek</button>
            <label class="bh-btn bh-btn-yellow" style="cursor:pointer">
              + Lokaal audiobestand
              <input type="file" id="ed-file-input" accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac,.aac" hidden />
            </label>
          </div>
        </div>
        <div id="ed-active-banner" class="bh-pill" style="align-self:flex-start">Geen audiobestand geladen</div>
      </section>

      <!-- Waveform & Regio-preview -->
      <section class="bh-card" style="display:flex;flex-direction:column;gap:0.85rem">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0.5rem">
          <strong class="font-mono-tech">02 // WAVEFORM &amp; TRIMSELECTIE (180 BALKEN)</strong>
          <span class="font-mono-tech" style="font-size:0.74rem;color:var(--bh-muted)">
            Sleep de blauwe/gele blokken of klik op de golfvorm om te spoelen
          </span>
        </div>

        <div class="waveform-stage">
          <canvas id="ed-waveform-canvas" class="waveform-canvas" aria-label="Interactieve audiogolfvorm"></canvas>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:0.5rem">
          <div class="bh-pill">Positie: <strong id="ed-time-pos" class="font-mono-tech">0:00.00</strong></div>
          <div class="bh-pill" style="border-color:var(--bh-blue)">Start: <strong id="ed-time-start" class="font-mono-tech">0:00.00</strong></div>
          <div class="bh-pill" style="border-color:var(--bh-yellow)">Eind: <strong id="ed-time-end" class="font-mono-tech">0:00.00</strong></div>
          <div class="bh-pill">Selectie: <strong id="ed-time-dur" class="font-mono-tech">0:00.00</strong></div>
        </div>

        <div style="display:grid;gap:0.75rem;grid-template-columns:repeat(auto-fit,minmax(220px,1fr))">
          <label style="display:flex;flex-direction:column;gap:0.3rem">
            <span class="font-mono-tech" style="font-size:0.74rem">Trim Start</span>
            <input type="range" id="ed-start-slider" class="bh-range bh-range-blue" min="0" max="100" step="0.01" value="0" disabled />
          </label>
          <label style="display:flex;flex-direction:column;gap:0.3rem">
            <span class="font-mono-tech" style="font-size:0.74rem">Trim Eind</span>
            <input type="range" id="ed-end-slider" class="bh-range bh-range-yellow" min="0" max="100" step="0.01" value="100" disabled />
          </label>
          <label style="display:flex;flex-direction:column;gap:0.3rem">
            <span class="font-mono-tech" style="font-size:0.74rem">Fade-in: <strong id="ed-fadein-val">0.0s</strong></span>
            <input type="range" id="ed-fadein-slider" class="bh-range bh-range-blue" min="0" max="5" step="0.1" value="0" disabled />
          </label>
          <label style="display:flex;flex-direction:column;gap:0.3rem">
            <span class="font-mono-tech" style="font-size:0.74rem">Fade-out: <strong id="ed-fadeout-val">0.0s</strong></span>
            <input type="range" id="ed-fadeout-slider" class="bh-range bh-range-red" min="0" max="5" step="0.1" value="0" disabled />
          </label>
        </div>

        <div style="display:flex;align-items:center;gap:0.55rem;flex-wrap:wrap">
          <button type="button" class="bh-btn bh-btn-blue" id="ed-play-btn" disabled>▶ Preview selectie</button>
          <button type="button" class="bh-btn" id="ed-stop-btn" disabled>■ Stop</button>
          <button type="button" class="bh-btn" id="ed-loop-btn" aria-pressed="false" disabled>Loop: Uit</button>
        </div>
      </section>

      <!-- Exporteren -->
      <section class="bh-card" style="display:flex;flex-direction:column;gap:0.85rem">
        <strong class="font-mono-tech">03 // EXPORTEREN &amp; OPSLAAN</strong>

        <div class="format-keys" role="radiogroup" aria-label="Exportformaat" id="ed-format-keys">
          ${OUTPUT_FORMATS.map(
            (f) => `
            <button type="button" class="format-key format-key-editor" role="radio" aria-checked="${f.id === 'wav'}" data-format="${f.id}">
              <strong style="font-size:1rem">${f.label}</strong>
              <span class="font-mono-tech" style="font-size:0.7rem;opacity:0.85">${f.id === 'wav' ? 'Direct · Lossless' : f.tagline}</span>
            </button>
          `,
          ).join('')}
        </div>

        <div id="ed-quality-wrap" hidden style="display:flex;gap:0.5rem;align-items:center;flex-wrap:wrap">
          <span class="font-mono-tech" style="font-size:0.75rem">Bitrate:</span>
          <div class="bh-seg-group" id="ed-quality-group">
            ${QUALITY_PRESETS.map(
              (q) => `
              <button type="button" class="bh-seg-btn" aria-pressed="${q.id === 'balanced'}" data-quality="${q.id}">
                ${q.label} (${q.kbps}k)
              </button>
            `,
            ).join('')}
          </div>
        </div>

        <label style="display:flex;flex-direction:column;gap:0.3rem">
          <span class="font-mono-tech" style="font-size:0.75rem">Naam voor bewerkte track</span>
          <div style="display:flex">
            <input type="text" id="ed-export-name" class="bh-input" placeholder="mijn-clip_trim" />
            <span id="ed-export-ext" class="bh-pill" style="border-left:none;background:var(--bh-surface-alt)">.wav</span>
          </div>
        </label>

        <div style="display:flex;gap:0.55rem;flex-wrap:wrap">
          <button type="button" class="bh-btn bh-btn-yellow" id="ed-export-btn" disabled>■ Exporteer trim</button>
        </div>

        <div id="ed-progress-box" hidden style="display:flex;flex-direction:column;gap:0.35rem">
          <div class="font-mono-tech" id="ed-progress-label" style="font-size:0.76rem">Exporteren...</div>
          <div class="progress-track"><div class="progress-fill progress-fill-yellow" id="ed-progress-fill"></div></div>
        </div>

        <div id="ed-result-box" hidden style="display:flex;flex-direction:column;gap:0.75rem;padding:0.9rem;border:3px solid var(--bh-border);background:var(--bh-bg)">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.5rem">
            <span class="bh-pill bh-bg-yellow">EXPORT KLAAR</span>
            <span class="font-mono-tech" id="ed-result-meta" style="font-size:0.76rem">—</span>
          </div>
          <audio id="ed-result-audio" controls style="width:100%"></audio>
          <div style="display:flex;flex-wrap:wrap;gap:0.5rem">
            <button type="button" class="bh-btn bh-btn-blue" id="ed-save-lib-btn">▶ Opslaan in Bibliotheek</button>
            <button type="button" class="bh-btn" id="ed-save-device-btn">Download / Opslaan</button>
            <button type="button" class="bh-btn" id="ed-share-btn">Delen</button>
          </div>
        </div>
      </section>
    </div>
  `;

  const libSelect = container.querySelector('#ed-library-select') as HTMLSelectElement;
  const fileInput = container.querySelector('#ed-file-input') as HTMLInputElement;
  const activeBanner = container.querySelector('#ed-active-banner') as HTMLElement;
  const canvas = container.querySelector('#ed-waveform-canvas') as HTMLCanvasElement;

  const posEl = container.querySelector('#ed-time-pos') as HTMLElement;
  const startEl = container.querySelector('#ed-time-start') as HTMLElement;
  const endEl = container.querySelector('#ed-time-end') as HTMLElement;
  const durEl = container.querySelector('#ed-time-dur') as HTMLElement;

  const startSlider = container.querySelector('#ed-start-slider') as HTMLInputElement;
  const endSlider = container.querySelector('#ed-end-slider') as HTMLInputElement;
  const fadeInSlider = container.querySelector('#ed-fadein-slider') as HTMLInputElement;
  const fadeOutSlider = container.querySelector('#ed-fadeout-slider') as HTMLInputElement;
  const fadeInVal = container.querySelector('#ed-fadein-val') as HTMLElement;
  const fadeOutVal = container.querySelector('#ed-fadeout-val') as HTMLElement;

  const playBtn = container.querySelector('#ed-play-btn') as HTMLButtonElement;
  const stopBtn = container.querySelector('#ed-stop-btn') as HTMLButtonElement;
  const loopBtn = container.querySelector('#ed-loop-btn') as HTMLButtonElement;
  const undoBtn = container.querySelector('#ed-undo') as HTMLButtonElement;
  const redoBtn = container.querySelector('#ed-redo') as HTMLButtonElement;
  const resetBtn = container.querySelector('#ed-reset') as HTMLButtonElement;

  const formatKeys = Array.from(container.querySelectorAll<HTMLButtonElement>('#ed-format-keys .format-key'));
  const qualityBtns = Array.from(container.querySelectorAll<HTMLButtonElement>('#ed-quality-group .bh-seg-btn'));
  const qualityWrap = container.querySelector('#ed-quality-wrap') as HTMLElement;
  const exportNameInput = container.querySelector('#ed-export-name') as HTMLInputElement;
  const exportExtBadge = container.querySelector('#ed-export-ext') as HTMLElement;
  const exportBtn = container.querySelector('#ed-export-btn') as HTMLButtonElement;

  const progBox = container.querySelector('#ed-progress-box') as HTMLElement;
  const progLabel = container.querySelector('#ed-progress-label') as HTMLElement;
  const progFill = container.querySelector('#ed-progress-fill') as HTMLElement;

  const resultBox = container.querySelector('#ed-result-box') as HTMLElement;
  const resultMeta = container.querySelector('#ed-result-meta') as HTMLElement;
  const resultAudio = container.querySelector('#ed-result-audio') as HTMLAudioElement;

  let sourceBlob: Blob | null = null;
  let sourceFileName = '';
  let sourceTitle = '';
  let audioBuffer: AudioBuffer | null = null;
  let duration = 0;

  let selection: TrimSelection = { startSec: 0, endSec: 0, fadeInSec: 0, fadeOutSec: 0 };
  let undoStack: TrimSelection[] = [];
  let redoStack: TrimSelection[] = [];

  let exportFormat: OutputFormatId = 'wav';
  let exportQuality: QualityId = 'balanced';
  let exportedBlob: Blob | null = null;
  let exportedFileName = '';
  let exportedUrl: string | null = null;
  let isLooping = false;
  let isExporting = false;

  const regionPlayer = new RegionPlayer((posSec, playing) => {
    posEl.textContent = formatPreciseTime(posSec);
    playBtn.textContent = playing ? '⏸ Pauze preview' : '▶ Preview selectie';
    waveform.update({ playheadSec: posSec });
  });

  const waveform = new WaveformCanvasView(canvas, {
    onTrimChange: (startSec, endSec, commit) => {
      if (commit) pushUndo();
      applySelection({ ...selection, startSec, endSec });
    },
    onSeek: (sec) => {
      regionPlayer.seek(sec);
    },
  });

  function pushUndo(): void {
    undoStack.push({ ...selection });
    if (undoStack.length > 40) undoStack.shift();
    redoStack = [];
    syncUndoButtons();
  }

  function syncUndoButtons(): void {
    undoBtn.disabled = undoStack.length === 0;
    redoBtn.disabled = redoStack.length === 0;
  }

  function applySelection(next: TrimSelection): void {
    const minLen = Math.min(0.5, duration);
    const startSec = clamp(next.startSec, 0, Math.max(0, duration - minLen));
    const endSec = clamp(next.endSec, Math.min(duration, startSec + minLen), duration);
    const clipLen = Math.max(0.05, endSec - startSec);
    const fadeInSec = clamp(next.fadeInSec, 0, Math.min(5, clipLen / 2));
    const fadeOutSec = clamp(next.fadeOutSec, 0, Math.min(5, clipLen / 2));

    selection = { startSec, endSec, fadeInSec, fadeOutSec };

    startSlider.value = startSec.toFixed(2);
    endSlider.value = endSec.toFixed(2);
    fadeInSlider.value = fadeInSec.toFixed(1);
    fadeOutSlider.value = fadeOutSec.toFixed(1);
    fadeInVal.textContent = `${fadeInSec.toFixed(1)}s`;
    fadeOutVal.textContent = `${fadeOutSec.toFixed(1)}s`;

    startEl.textContent = formatPreciseTime(startSec);
    endEl.textContent = formatPreciseTime(endSec);
    durEl.textContent = formatPreciseTime(Math.max(0, endSec - startSec));

    regionPlayer.setRegion(startSec, endSec, fadeInSec, fadeOutSec);
    waveform.update({
      startSec,
      endSec,
      fadeInSec,
      fadeOutSec,
      playheadSec: regionPlayer.getPlayhead(),
    });
  }

  function clearExportResult(): void {
    if (exportedUrl) {
      URL.revokeObjectURL(exportedUrl);
      exportedUrl = null;
    }
    exportedBlob = null;
    exportedFileName = '';
    resultAudio.src = '';
    resultBox.hidden = true;
  }

  async function loadAudioPayload(payload: EditorLoadPayload): Promise<void> {
    if (payload.blob.size === 0) {
      bus.emit('error:show', { error: new StudioError('EMPTY_FILE'), context: 'Editor' });
      return;
    }
    if (payload.blob.size > MAX_AUDIO_BYTES) {
      bus.emit('error:show', { error: new StudioError('TOO_BIG'), context: 'Editor' });
      return;
    }

    regionPlayer.stop();
    clearExportResult();
    activeBanner.textContent = `Waveform decoderen: ${payload.title}...`;

    try {
      const decoded = await decodeAudioForEditor(payload.blob);
      sourceBlob = payload.blob;
      sourceFileName = payload.fileName;
      sourceTitle = payload.title;
      audioBuffer = decoded.audioBuffer;
      duration = decoded.duration;

      undoStack = [];
      redoStack = [];
      syncUndoButtons();

      startSlider.max = duration.toFixed(2);
      endSlider.max = duration.toFixed(2);
      startSlider.disabled = false;
      endSlider.disabled = false;
      fadeInSlider.disabled = false;
      fadeOutSlider.disabled = false;
      playBtn.disabled = false;
      stopBtn.disabled = false;
      loopBtn.disabled = false;
      resetBtn.disabled = false;
      exportBtn.disabled = false;

      regionPlayer.setBuffer(audioBuffer);
      waveform.update({ peaks: decoded.peaks, duration });
      applySelection({ startSec: 0, endSec: duration, fadeInSec: 0, fadeOutSec: 0 });

      exportNameInput.value = `${sanitizeBaseName(stripExtension(payload.title || payload.fileName), 'audio')}_trim`;
      activeBanner.textContent = `${payload.title} · ${formatPreciseTime(duration)} · ${(decoded.sampleRate / 1000).toFixed(1)} kHz · ${decoded.channels}ch`;
      bus.emit('toast:show', { message: `"${payload.title}" geladen in Editor.`, tone: 'success' });
    } catch (err) {
      activeBanner.textContent = 'Kon audiobestand niet decoderen.';
      bus.emit('error:show', { error: new StudioError('INVALID_MEDIA', undefined, String(err)), context: 'Editor' });
    }
  }

  async function refreshLibraryDropdown(): Promise<void> {
    const tracks = await getAllTracks();
    const prev = libSelect.value;
    libSelect.innerHTML =
      '<option value="">— Kies een nummer uit de bibliotheek —</option>' +
      tracks
        .map(
          (t) =>
            `<option value="${escapeHtml(t.id)}">${escapeHtml(t.title)} — ${escapeHtml(t.artist)} (${formatPreciseTime(t.duration)})</option>`,
        )
        .join('');
    if (prev && tracks.some((t) => t.id === prev)) {
      libSelect.value = prev;
    }
  }

  void refreshLibraryDropdown();
  bus.on('library:changed', () => void refreshLibraryDropdown());

  bus.on('editor:load', (payload) => {
    void loadAudioPayload(payload);
  });

  container.querySelector('#ed-load-lib-btn')?.addEventListener('click', async () => {
    const id = libSelect.value;
    if (!id) {
      bus.emit('toast:show', { message: 'Kies eerst een nummer uit de lijst.', tone: 'warn' });
      return;
    }
    const tracks = await getAllTracks();
    const tr = tracks.find((t) => t.id === id);
    const blob = await getTrackAudio(id);
    if (!tr || !blob) return;
    await loadAudioPayload({
      trackId: tr.id,
      blob,
      title: tr.title,
      fileName: tr.fileName,
      durationHint: tr.duration,
    });
  });

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    if (!isAudioFile(file)) {
      bus.emit('error:show', { error: new StudioError('NOT_AN_AUDIO'), context: 'Editor' });
      return;
    }
    void loadAudioPayload({
      blob: file,
      title: stripExtension(file.name),
      fileName: file.name,
    });
  });

  startSlider.addEventListener('pointerdown', () => pushUndo());
  endSlider.addEventListener('pointerdown', () => pushUndo());
  fadeInSlider.addEventListener('pointerdown', () => pushUndo());
  fadeOutSlider.addEventListener('pointerdown', () => pushUndo());

  startSlider.addEventListener('input', () => {
    applySelection({ ...selection, startSec: Number(startSlider.value) });
  });
  endSlider.addEventListener('input', () => {
    applySelection({ ...selection, endSec: Number(endSlider.value) });
  });
  fadeInSlider.addEventListener('input', () => {
    applySelection({ ...selection, fadeInSec: Number(fadeInSlider.value) });
  });
  fadeOutSlider.addEventListener('input', () => {
    applySelection({ ...selection, fadeOutSec: Number(fadeOutSlider.value) });
  });

  playBtn.addEventListener('click', () => {
    if (regionPlayer.isPlaying()) regionPlayer.pause();
    else regionPlayer.play();
  });

  stopBtn.addEventListener('click', () => regionPlayer.stop());

  loopBtn.addEventListener('click', () => {
    isLooping = !isLooping;
    regionPlayer.setLoop(isLooping);
    loopBtn.setAttribute('aria-pressed', String(isLooping));
    loopBtn.textContent = isLooping ? 'Loop: Aan' : 'Loop: Uit';
  });

  undoBtn.addEventListener('click', () => {
    const prev = undoStack.pop();
    if (!prev) return;
    redoStack.push({ ...selection });
    applySelection(prev);
    syncUndoButtons();
  });

  redoBtn.addEventListener('click', () => {
    const next = redoStack.pop();
    if (!next) return;
    undoStack.push({ ...selection });
    applySelection(next);
    syncUndoButtons();
  });

  resetBtn.addEventListener('click', () => {
    if (duration <= 0) return;
    pushUndo();
    applySelection({ startSec: 0, endSec: duration, fadeInSec: 0, fadeOutSec: 0 });
  });

  for (const key of formatKeys) {
    key.addEventListener('click', () => {
      exportFormat = (key.dataset.format as OutputFormatId) || 'wav';
      formatKeys.forEach((k) => k.setAttribute('aria-checked', String(k === key)));
      const spec = getFormatSpec(exportFormat);
      exportExtBadge.textContent = `.${spec.ext}`;
      qualityWrap.hidden = spec.lossless;
      void haptic('select');
    });
  }

  for (const btn of qualityBtns) {
    btn.addEventListener('click', () => {
      exportQuality = (btn.dataset.quality as QualityId) || 'balanced';
      qualityBtns.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      void haptic('select');
    });
  }

  exportBtn.addEventListener('click', async () => {
    if (!sourceBlob || !audioBuffer || isExporting) return;
    isExporting = true;
    exportBtn.disabled = true;
    clearExportResult();
    progBox.hidden = false;
    progLabel.textContent =
      exportFormat === 'wav' ? 'Directe lossless WAV genereren...' : `Exporteren naar ${exportFormat.toUpperCase()} via FFmpeg...`;
    progFill.style.width = '15%';

    try {
      const spec = getFormatSpec(exportFormat);
      const baseName = sanitizeBaseName(exportNameInput.value || `${sourceTitle}_trim`, 'audio_trim');
      let outBlob: Blob;

      if (exportFormat === 'wav') {
        // Fast pure-JS lossless WAV export (fixes Kotlin OOM bug, zero WASM overhead!)
        outBlob = encodeAudioBufferToWavBlob({
          audioBuffer,
          startSec: selection.startSec,
          endSec: selection.endSec,
          fadeInSec: selection.fadeInSec,
          fadeOutSec: selection.fadeOutSec,
        });
        progFill.style.width = '100%';
      } else {
        // Real AAC/MP3/OGG/FLAC encoding via shared FFmpeg.wasm engine (fixes Kotlin raw-mux M4A bug!)
        outBlob = await audioEngine.trimAndExport({
          blob: sourceBlob,
          fileName: sourceFileName,
          format: exportFormat,
          quality: exportQuality,
          title: baseName,
          startSec: selection.startSec,
          endSec: selection.endSec,
          fadeInSec: selection.fadeInSec,
          fadeOutSec: selection.fadeOutSec,
          onProgress: (pct) => {
            progFill.style.width = `${pct}%`;
            progLabel.textContent = `Exporteren (${pct}%)...`;
          },
        });
      }

      exportedBlob = outBlob;
      exportedFileName = `${baseName}.${spec.ext}`;
      exportedUrl = URL.createObjectURL(outBlob);
      resultAudio.src = exportedUrl;
      resultMeta.textContent = `${exportedFileName} · ${formatPreciseTime(selection.endSec - selection.startSec)} · ${formatBytes(outBlob.size)}`;
      resultBox.hidden = false;
      burstBauhausConfetti();
      await haptic('success');
      bus.emit('toast:show', { message: `Export gereed: ${exportedFileName}`, tone: 'success' });
    } catch (err) {
      bus.emit('error:show', { error: err, context: 'Editor Export' });
    } finally {
      isExporting = false;
      exportBtn.disabled = false;
      progBox.hidden = true;
      progFill.style.width = '0%';
    }
  });

  container.querySelector('#ed-save-device-btn')?.addEventListener('click', async () => {
    if (!exportedBlob || !exportedFileName) return;
    try {
      const saved = await saveBlobToDevice(exportedBlob, exportedFileName);
      bus.emit('toast:show', { message: `Opgeslagen als ${saved}`, tone: 'success' });
    } catch (err) {
      bus.emit('error:show', { error: err, context: 'Opslaan' });
    }
  });

  container.querySelector('#ed-share-btn')?.addEventListener('click', async () => {
    if (!exportedBlob || !exportedFileName) return;
    try {
      await shareAudioBlob(exportedBlob, exportedFileName);
    } catch (err) {
      bus.emit('error:show', { error: err, context: 'Delen' });
    }
  });

  container.querySelector('#ed-save-lib-btn')?.addEventListener('click', async () => {
    if (!exportedBlob || !exportedFileName) return;
    try {
      const clipDur = Math.max(0.05, selection.endSec - selection.startSec);
      const track: TrackRecord = {
        id: newId(),
        title: stripExtension(exportedFileName),
        artist: 'Audio Editor',
        album: 'Eddiecool Editor',
        duration: clipDur,
        fileName: exportedFileName,
        mime: exportedBlob.type || 'audio/wav',
        size: exportedBlob.size,
        fingerprint: `${exportedFileName}|${exportedBlob.size}|${Date.now()}`,
        addedAt: Date.now(),
        artwork: null,
        thumb: null,
        lyricsRaw: '',
        lyricsSynced: false,
        source: 'editor',
      };
      await saveTrack(track, exportedBlob);
      bus.emit('library:changed', { reason: 'edit', trackId: track.id });
      bus.emit('toast:show', { message: `"${track.title}" opgeslagen in de Bibliotheek!`, tone: 'success' });
    } catch (err) {
      bus.emit('error:show', { error: err, context: 'Bibliotheek' });
    }
  });

  // Pause preview when navigating away from editor
  bus.on('route:change', ({ route }) => {
    if (route !== 'editor' && regionPlayer.isPlaying()) {
      regionPlayer.pause();
    }
    if (route === 'editor') {
      requestAnimationFrame(() => waveform.render());
    }
  });
}
