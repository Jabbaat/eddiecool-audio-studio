import type { AppEventMap, AudioProbe, OutputFormatId, QualityId, RipResultPayload, TrackRecord } from '../../core/types';
import type { EventBus } from '../../core/events';
import { StudioError } from '../../core/errors';
import { audioEngine } from '../../core/ffmpeg';
import {
  MAX_OUTPUT_BYTES,
  MAX_VIDEO_BYTES,
  OUTPUT_FORMATS,
  QUALITY_PRESETS,
  canCopyAacToM4a,
  estimateOutputBytes,
  getFormatSpec,
} from '../../core/formats';
import {
  formatBytes,
  formatDuration,
  isVideoFile,
  newId,
  sanitizeBaseName,
  stripExtension,
} from '../../core/format';
import { saveTrack } from '../../core/db';
import { haptic, saveBlobToDevice, shareAudioBlob } from '../../native/device';
import { burstBauhausConfetti, escapeHtml } from '../../ui/dom';

const STATUS_LINES = [
  'Geluidsspoor uit de video halen...',
  'Audioframes nauwkeurig omzetten...',
  'Kwaliteit en metadata vastleggen...',
  'Bijna klaar met uitpakken...',
];

export function mountRipper(container: HTMLElement, deps: { bus: EventBus<AppEventMap> }): void {
  const { bus } = deps;

  container.innerHTML = `
    <div class="bh-section-header">
      <h2 class="bh-module-title">
        <span class="bh-shape-circle" aria-hidden="true"></span>
        <span>Video-naar-Audio Ripper</span>
      </h2>
      <span class="bh-pill">100% lokaal · FFmpeg.wasm</span>
    </div>

    <div style="display:grid;gap:1rem">
      <!-- STAP 01: Video kiezen -->
      <section class="bh-card bh-card-accent-red" id="rip-step-1" style="display:flex;flex-direction:column;gap:0.85rem">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem">
          <strong class="font-mono-tech">01 // KIES VIDEOBESTAND</strong>
          <button type="button" class="bh-btn bh-btn-sm" id="rip-clear-btn" hidden>Andere video</button>
        </div>

        <div id="rip-dropzone" class="drop-zone" role="button" tabindex="0" aria-label="Kies of sleep een videobestand">
          <div style="margin-bottom:0.4rem"><span class="bh-shape-circle" style="width:28px;height:28px"></span></div>
          <strong>Klik of sleep een video hierheen</strong>
          <div class="font-mono-tech" style="font-size:0.75rem;color:var(--bh-muted);margin-top:0.25rem">
            MP4 · M4V · MOV · MKV · WebM · 3GP (tot 4 GB)
          </div>
          <input type="file" id="rip-file-input" accept="video/*,.mp4,.m4v,.mov,.mkv,.webm,.3gp" hidden />
        </div>

        <div id="rip-preview-box" hidden style="display:grid;gap:0.85rem;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));align-items:center">
          <div style="border:2.5px solid var(--bh-border);background:#000;aspect-ratio:16/9;overflow:hidden;position:relative">
            <video id="rip-video" controls muted playsinline style="width:100%;height:100%;object-fit:contain;display:block"></video>
            <div id="rip-video-fallback" hidden style="position:absolute;inset:0;display:grid;place-items:center;padding:1rem;text-align:center;color:#F6F3EA;font-size:0.82rem;background:#111">
              Voorbeeld niet afspeelbaar in browser (bijv. MKV), maar audio rippen werkt gewoon.
            </div>
          </div>
          <div style="display:flex;flex-direction:column;gap:0.45rem">
            <div style="font-weight:800;word-break:break-word" id="rip-file-name">—</div>
            <div style="display:flex;flex-wrap:wrap;gap:0.4rem" id="rip-badges"></div>
            <div id="rip-probe-note" class="font-mono-tech" style="font-size:0.76rem;color:var(--bh-muted)">
              Audiospoor analyseren...
            </div>
          </div>
        </div>
      </section>

      <!-- STAP 02: Formaat & kwaliteit -->
      <section class="bh-card" id="rip-step-2" style="display:flex;flex-direction:column;gap:0.9rem">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0.5rem">
          <strong class="font-mono-tech">02 // FORMAAT &amp; KWALITEIT</strong>
          <span class="bh-pill" id="rip-copy-badge" hidden style="border-color:var(--bh-blue)">⚡ Directe AAC stream-copy</span>
        </div>

        <div class="format-keys" role="radiogroup" aria-label="Uitvoerformaat" id="rip-format-keys">
          ${OUTPUT_FORMATS.map(
            (f, idx) => `
            <button type="button" class="format-key" role="radio" aria-checked="${idx === 0}" data-format="${f.id}">
              <strong style="font-size:1rem">${f.label}</strong>
              <span class="font-mono-tech" style="font-size:0.7rem;opacity:0.85">${f.tagline}</span>
            </button>
          `,
          ).join('')}
        </div>

        <div id="rip-quality-wrap" style="display:flex;flex-wrap:wrap;gap:0.65rem;align-items:center;justify-content:space-between">
          <div class="bh-seg-group" role="radiogroup" aria-label="Bitrate kwaliteit" id="rip-quality-group">
            ${QUALITY_PRESETS.map(
              (q) => `
              <button type="button" class="bh-seg-btn" role="radio" aria-pressed="${q.id === 'balanced'}" data-quality="${q.id}">
                ${q.label} (${q.kbps}k)
              </button>
            `,
            ).join('')}
          </div>
          <span class="font-mono-tech" id="rip-estimate" style="font-size:0.78rem;color:var(--bh-muted)">Geschatte grootte: —</span>
        </div>

        <div id="rip-lossless-note" hidden class="bh-pill" style="border-color:var(--bh-yellow)">
          Lossless formaat: volledige geluidskwaliteit zonder bitrate-verlies.
        </div>

        <label style="display:flex;flex-direction:column;gap:0.35rem">
          <span class="font-mono-tech" style="font-size:0.75rem">Uitvoer bestandsnaam</span>
          <div style="display:flex;align-items:stretch">
            <input type="text" id="rip-output-name" class="bh-input" placeholder="mijn-audio" />
            <span id="rip-ext-badge" class="bh-pill" style="border-left:none;background:var(--bh-surface-alt)">.mp3</span>
          </div>
        </label>

        <div id="rip-size-warning" hidden class="bh-pill" style="border-color:var(--bh-red);color:var(--bh-red)">
          Let op: geschatte uitvoer overschrijdt 1,2 GB. Kies liever MP3, M4A of OGG.
        </div>
      </section>

      <!-- STAP 03: Rippen & resultaat -->
      <section class="bh-card" id="rip-step-3" style="display:flex;flex-direction:column;gap:0.85rem">
        <strong class="font-mono-tech">03 // AUDIO EXTRAHEREN</strong>

        <div style="display:flex;gap:0.6rem;flex-wrap:wrap">
          <button type="button" class="bh-btn bh-btn-red" id="rip-start-btn" disabled>● Rip audio uit video</button>
          <button type="button" class="bh-btn" id="rip-cancel-btn" hidden>Annuleren</button>
        </div>

        <div id="rip-progress-box" hidden style="display:flex;flex-direction:column;gap:0.65rem;padding:0.85rem;border:2.5px solid var(--bh-border);background:var(--bh-bg)">
          <div style="display:flex;align-items:center;gap:0.85rem">
            <div class="bauhaus-reel" aria-hidden="true"></div>
            <div style="flex:1;min-width:0">
              <div id="rip-status-text" style="font-weight:700">${STATUS_LINES[0]}</div>
              <div class="font-mono-tech" id="rip-pct-text" style="font-size:0.78rem;color:var(--bh-muted)">0%</div>
            </div>
          </div>
          <div class="progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" id="rip-progressbar">
            <div class="progress-fill" id="rip-progress-fill"></div>
          </div>
        </div>

        <div id="rip-result-box" hidden style="display:flex;flex-direction:column;gap:0.8rem;padding:1rem;border:3px solid var(--bh-border);background:var(--bh-bg)">
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0.5rem">
            <span class="bh-pill bh-bg-red" style="border-color:var(--bh-border)">KLAAR!</span>
            <span class="font-mono-tech" id="rip-result-meta" style="font-size:0.78rem">—</span>
          </div>
          <audio id="rip-result-audio" controls style="width:100%"></audio>
          <div style="display:flex;flex-wrap:wrap;gap:0.5rem">
            <button type="button" class="bh-btn bh-btn-blue" id="rip-add-lib-btn">▶ Opslaan in Bibliotheek</button>
            <button type="button" class="bh-btn bh-btn-yellow" id="rip-open-editor-btn">■ Open in Editor</button>
            <button type="button" class="bh-btn" id="rip-save-device-btn">Download / Opslaan</button>
            <button type="button" class="bh-btn" id="rip-share-btn">Delen</button>
          </div>
        </div>
      </section>
    </div>
  `;

  const fileInput = container.querySelector('#rip-file-input') as HTMLInputElement;
  const dropzone = container.querySelector('#rip-dropzone') as HTMLElement;
  const clearBtn = container.querySelector('#rip-clear-btn') as HTMLButtonElement;
  const previewBox = container.querySelector('#rip-preview-box') as HTMLElement;
  const videoEl = container.querySelector('#rip-video') as HTMLVideoElement;
  const videoFallback = container.querySelector('#rip-video-fallback') as HTMLElement;
  const fileNameEl = container.querySelector('#rip-file-name') as HTMLElement;
  const badgesEl = container.querySelector('#rip-badges') as HTMLElement;
  const probeNoteEl = container.querySelector('#rip-probe-note') as HTMLElement;

  const formatKeys = Array.from(container.querySelectorAll<HTMLButtonElement>('#rip-format-keys .format-key'));
  const qualityBtns = Array.from(container.querySelectorAll<HTMLButtonElement>('#rip-quality-group .bh-seg-btn'));
  const qualityWrap = container.querySelector('#rip-quality-wrap') as HTMLElement;
  const losslessNote = container.querySelector('#rip-lossless-note') as HTMLElement;
  const copyBadge = container.querySelector('#rip-copy-badge') as HTMLElement;
  const estimateEl = container.querySelector('#rip-estimate') as HTMLElement;
  const sizeWarningEl = container.querySelector('#rip-size-warning') as HTMLElement;
  const outputNameInput = container.querySelector('#rip-output-name') as HTMLInputElement;
  const extBadge = container.querySelector('#rip-ext-badge') as HTMLElement;

  const startBtn = container.querySelector('#rip-start-btn') as HTMLButtonElement;
  const cancelBtn = container.querySelector('#rip-cancel-btn') as HTMLButtonElement;
  const progressBox = container.querySelector('#rip-progress-box') as HTMLElement;
  const statusTextEl = container.querySelector('#rip-status-text') as HTMLElement;
  const pctTextEl = container.querySelector('#rip-pct-text') as HTMLElement;
  const progressBar = container.querySelector('#rip-progressbar') as HTMLElement;
  const progressFill = container.querySelector('#rip-progress-fill') as HTMLElement;

  const resultBox = container.querySelector('#rip-result-box') as HTMLElement;
  const resultMetaEl = container.querySelector('#rip-result-meta') as HTMLElement;
  const resultAudio = container.querySelector('#rip-result-audio') as HTMLAudioElement;

  let selectedFile: File | null = null;
  let videoUrl: string | null = null;
  let resultUrl: string | null = null;
  let probeInfo: AudioProbe | null = null;
  let selectedFormat: OutputFormatId = 'mp3';
  let selectedQuality: QualityId = 'balanced';
  let lastResult: RipResultPayload | null = null;
  let isRipping = false;
  let statusTicker: number | null = null;

  function updateEstimateAndControls(): void {
    const spec = getFormatSpec(selectedFormat);
    extBadge.textContent = `.${spec.ext}`;
    qualityWrap.hidden = spec.lossless;
    losslessNote.hidden = !spec.lossless;

    const streamCopy = canCopyAacToM4a(selectedFormat, probeInfo);
    copyBadge.hidden = !streamCopy;

    const dur = probeInfo?.duration || (Number.isFinite(videoEl.duration) ? videoEl.duration : 0);
    const estBytes = estimateOutputBytes(dur, selectedFormat, selectedQuality, probeInfo);
    estimateEl.textContent = estBytes > 0 ? `Geschatte grootte: ~${formatBytes(estBytes)}` : 'Geschatte grootte: —';

    const tooBig = estBytes > MAX_OUTPUT_BYTES;
    sizeWarningEl.hidden = !tooBig;

    const noAudio = probeInfo !== null && !probeInfo.hasAudio;
    startBtn.disabled = !selectedFile || isRipping || tooBig || noAudio;
  }

  function clearResult(): void {
    if (resultUrl) {
      URL.revokeObjectURL(resultUrl);
      resultUrl = null;
    }
    resultAudio.src = '';
    lastResult = null;
    resultBox.hidden = true;
  }

  function resetSelection(): void {
    clearResult();
    if (videoUrl) {
      URL.revokeObjectURL(videoUrl);
      videoUrl = null;
    }
    selectedFile = null;
    probeInfo = null;
    videoEl.src = '';
    videoFallback.hidden = true;
    previewBox.hidden = true;
    dropzone.hidden = false;
    clearBtn.hidden = true;
    outputNameInput.value = '';
    badgesEl.innerHTML = '';
    probeNoteEl.textContent = '';
    updateEstimateAndControls();
  }

  async function handleVideoFile(file: File): Promise<void> {
    if (file.size === 0) {
      bus.emit('error:show', { error: new StudioError('EMPTY_FILE'), context: 'Ripper' });
      return;
    }
    if (!isVideoFile(file)) {
      bus.emit('error:show', { error: new StudioError('NOT_A_VIDEO'), context: 'Ripper' });
      return;
    }
    if (file.size > MAX_VIDEO_BYTES) {
      bus.emit('error:show', { error: new StudioError('TOO_BIG'), context: 'Ripper' });
      return;
    }

    clearResult();
    if (videoUrl) URL.revokeObjectURL(videoUrl);

    selectedFile = file;
    probeInfo = null;
    videoUrl = URL.createObjectURL(file);
    videoFallback.hidden = true;
    videoEl.src = videoUrl;
    previewBox.hidden = false;
    dropzone.hidden = true;
    clearBtn.hidden = false;

    fileNameEl.textContent = file.name;
    outputNameInput.value = sanitizeBaseName(stripExtension(file.name), 'geripte-audio');
    badgesEl.innerHTML = `<span class="bh-pill">${formatBytes(file.size)}</span>`;
    probeNoteEl.textContent = 'Audiospoor inspecteren met FFmpeg...';
    updateEstimateAndControls();

    try {
      const info = await audioEngine.probe(file, file.name);
      if (selectedFile !== file) return;
      probeInfo = info;

      const pills = [`<span class="bh-pill">${formatBytes(file.size)}</span>`];
      if (info.duration > 0) pills.push(`<span class="bh-pill">${formatDuration(info.duration)}</span>`);
      if (info.hasAudio) {
        const ch = info.channels === 1 ? 'mono' : info.channels === 2 ? 'stereo' : info.channels ? `${info.channels}ch` : '';
        const sr = info.sampleRate ? `${(info.sampleRate / 1000).toFixed(1)} kHz` : '';
        const detail = [info.codec?.toUpperCase(), sr, ch].filter(Boolean).join(' · ');
        if (detail) pills.push(`<span class="bh-pill">${escapeHtml(detail)}</span>`);
        probeNoteEl.textContent = 'Audiospoor gevonden — klaar om te rippen.';
      } else {
        pills.push('<span class="bh-pill" style="border-color:var(--bh-red);color:var(--bh-red)">Geen audio</span>');
        probeNoteEl.textContent = 'Waarschuwing: deze video bevat geen geluidsspoor.';
      }
      badgesEl.innerHTML = pills.join('');
      updateEstimateAndControls();
    } catch {
      if (selectedFile !== file) return;
      probeNoteEl.textContent = 'Kon details vooraf niet lezen; rippen kan nog steeds worden geprobeerd.';
      updateEstimateAndControls();
    }
  }

  videoEl.addEventListener('error', () => {
    videoFallback.hidden = false;
  });
  videoEl.addEventListener('loadedmetadata', () => {
    updateEstimateAndControls();
  });

  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('is-dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('is-dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file) void handleVideoFile(file);
  });

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) void handleVideoFile(file);
    fileInput.value = '';
  });

  clearBtn.addEventListener('click', () => resetSelection());

  for (const key of formatKeys) {
    key.addEventListener('click', () => {
      selectedFormat = (key.dataset.format as OutputFormatId) || 'mp3';
      formatKeys.forEach((k) => k.setAttribute('aria-checked', String(k === key)));
      void haptic('select');
      updateEstimateAndControls();
    });
  }

  for (const btn of qualityBtns) {
    btn.addEventListener('click', () => {
      selectedQuality = (btn.dataset.quality as QualityId) || 'balanced';
      qualityBtns.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      void haptic('select');
      updateEstimateAndControls();
    });
  }

  startBtn.addEventListener('click', async () => {
    if (!selectedFile || isRipping) return;
    isRipping = true;
    clearResult();
    startBtn.disabled = true;
    cancelBtn.hidden = false;
    progressBox.hidden = false;
    progressFill.style.width = '2%';
    pctTextEl.textContent = '2%';

    let lineIdx = 0;
    statusTextEl.textContent = STATUS_LINES[0];
    statusTicker = window.setInterval(() => {
      lineIdx = (lineIdx + 1) % STATUS_LINES.length;
      statusTextEl.textContent = STATUS_LINES[lineIdx];
    }, 2400);

    try {
      const spec = getFormatSpec(selectedFormat);
      const baseTitle = sanitizeBaseName(outputNameInput.value || stripExtension(selectedFile.name), 'geripte-audio');
      const blob = await audioEngine.ripAudio({
        file: selectedFile,
        format: selectedFormat,
        quality: selectedQuality,
        title: baseTitle,
        probe: probeInfo,
        onProgress: (pct) => {
          progressFill.style.width = `${pct}%`;
          pctTextEl.textContent = `${pct}%`;
          progressBar.setAttribute('aria-valuenow', String(pct));
        },
      });

      const fileName = `${baseTitle}.${spec.ext}`;
      const duration = probeInfo?.duration || (Number.isFinite(videoEl.duration) ? videoEl.duration : 0);
      lastResult = {
        blob,
        fileName,
        format: selectedFormat,
        mime: spec.mime,
        size: blob.size,
        duration,
        title: baseTitle,
      };

      resultUrl = URL.createObjectURL(blob);
      resultAudio.src = resultUrl;
      resultMetaEl.textContent = `${fileName} · ${formatBytes(blob.size)}`;
      resultBox.hidden = false;
      burstBauhausConfetti();
      await haptic('success');
      bus.emit('toast:show', { message: `Audio geript: ${fileName}`, tone: 'success' });
    } catch (err) {
      bus.emit('error:show', { error: err, context: 'Ripper' });
    } finally {
      isRipping = false;
      if (statusTicker !== null) {
        clearInterval(statusTicker);
        statusTicker = null;
      }
      progressBox.hidden = true;
      cancelBtn.hidden = true;
      updateEstimateAndControls();
    }
  });

  cancelBtn.addEventListener('click', () => {
    audioEngine.cancel();
  });

  container.querySelector('#rip-save-device-btn')?.addEventListener('click', async () => {
    if (!lastResult) return;
    try {
      const saved = await saveBlobToDevice(lastResult.blob, lastResult.fileName);
      bus.emit('toast:show', { message: `Opgeslagen als ${saved}`, tone: 'success' });
    } catch (err) {
      bus.emit('error:show', { error: err, context: 'Opslaan' });
    }
  });

  container.querySelector('#rip-share-btn')?.addEventListener('click', async () => {
    if (!lastResult) return;
    try {
      const shared = await shareAudioBlob(lastResult.blob, lastResult.fileName);
      if (shared) bus.emit('toast:show', { message: 'Delen gestart.', tone: 'info' });
    } catch (err) {
      bus.emit('error:show', { error: err, context: 'Delen' });
    }
  });

  container.querySelector('#rip-add-lib-btn')?.addEventListener('click', async () => {
    if (!lastResult) return;
    try {
      const track: TrackRecord = {
        id: newId(),
        title: lastResult.title,
        artist: 'Audio Ripper',
        album: 'Eddiecool Ripper',
        duration: lastResult.duration || (Number.isFinite(resultAudio.duration) ? resultAudio.duration : 0),
        fileName: lastResult.fileName,
        mime: lastResult.mime,
        size: lastResult.size,
        fingerprint: `${lastResult.fileName}|${lastResult.size}|${Date.now()}`,
        addedAt: Date.now(),
        artwork: null,
        thumb: null,
        lyricsRaw: '',
        lyricsSynced: false,
        source: 'ripper',
      };
      await saveTrack(track, lastResult.blob);
      bus.emit('library:changed', { reason: 'rip', trackId: track.id });
      bus.emit('toast:show', { message: `"${track.title}" toegevoegd aan de Bibliotheek!`, tone: 'success' });
    } catch (err) {
      bus.emit('error:show', { error: err, context: 'Bibliotheek' });
    }
  });

  container.querySelector('#rip-open-editor-btn')?.addEventListener('click', () => {
    if (!lastResult) return;
    bus.emit('editor:load', {
      blob: lastResult.blob,
      title: lastResult.title,
      fileName: lastResult.fileName,
      durationHint: lastResult.duration || (Number.isFinite(resultAudio.duration) ? resultAudio.duration : 0),
    });
  });

  updateEstimateAndControls();
}
