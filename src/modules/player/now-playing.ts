import type { AppEventMap, TrackRecord } from '../../core/types';
import type { EventBus } from '../../core/events';
import { getTrackAudio, updateTrack } from '../../core/db';
import { formatDuration, formatLRCTime } from '../../core/format';
import { findActiveLine, parseLyrics, readTextFile } from '../../core/lyrics';
import { fetchLyricsFromLrcLib } from '../../core/lrclib';
import { attachLightDismissFallback, escapeHtml } from '../../ui/dom';
import type { PlaybackController } from './playback';

export interface NowPlayingController {
  open: () => void;
  openLyricsEditorFor: (track: TrackRecord) => void;
  refreshTrack: (track: TrackRecord) => void;
}

export function createNowPlayingSheet(
  host: HTMLElement,
  playback: PlaybackController,
  bus: EventBus<AppEventMap>,
  onTrackUpdated: (track: TrackRecord) => void,
): NowPlayingController {
  const dlg = document.createElement('dialog');
  dlg.className = 'np-dialog';
  dlg.setAttribute('closedby', 'any');
  dlg.setAttribute('aria-labelledby', 'np-title');
  dlg.innerHTML = `
    <div class="bh-dialog-head bh-bg-blue">
      <span class="bh-shape-triangle" style="border-left-color:#ffffff" aria-hidden="true"></span>
      <div style="flex:1;min-width:0">
        <h2 id="np-title" class="bh-dialog-title" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">Nu speelt</h2>
        <div id="np-artist" class="font-mono-tech" style="font-size:0.75rem;opacity:0.9">—</div>
      </div>
      <button type="button" class="bh-btn bh-btn-yellow bh-btn-sm" id="np-open-editor">■ Open in Editor</button>
      <button type="button" class="bh-icon-btn" id="np-close" aria-label="Sluiten">✕</button>
    </div>

    <div class="bh-dialog-body" style="display:flex;flex-direction:column;gap:0.9rem;overflow-y:auto;max-height:calc(100dvh - 8rem)">
      <div style="display:flex;flex-wrap:wrap;gap:0.5rem;align-items:center;justify-content:space-between">
        <div class="bh-seg-group" role="tablist">
          <button type="button" class="bh-seg-btn" id="np-tab-stage" role="tab" aria-selected="true">Cover &amp; Visualizer</button>
          <button type="button" class="bh-seg-btn" id="np-tab-lyrics" role="tab" aria-selected="false">Lyrics</button>
          <button type="button" class="bh-seg-btn" id="np-tab-lrc-edit" role="tab" aria-selected="false">LRC Editor</button>
        </div>
        <div style="display:flex;gap:0.4rem;flex-wrap:wrap">
          <button type="button" class="bh-btn bh-btn-sm" id="np-viz-toggle">Viz: Aan</button>
          <button type="button" class="bh-btn bh-btn-sm" id="np-wakelock-btn">Scherm aan: Uit</button>
          <select class="bh-select font-mono-tech" id="np-rate-select" aria-label="Afspeelsnelheid" style="width:auto;padding:0.25rem 0.5rem">
            <option value="0.75">0.75×</option>
            <option value="1" selected>1×</option>
            <option value="1.25">1.25×</option>
            <option value="1.5">1.5×</option>
          </select>
          <select class="bh-select font-mono-tech" id="np-sleep-select" aria-label="Slaaptimer" style="width:auto;padding:0.25rem 0.5rem">
            <option value="off">Slaap: Uit</option>
            <option value="5">Slaap: 5m</option>
            <option value="15">Slaap: 15m</option>
            <option value="30">Slaap: 30m</option>
            <option value="45">Slaap: 45m</option>
            <option value="60">Slaap: 60m</option>
            <option value="end">Einde nummer</option>
          </select>
        </div>
      </div>

      <!-- Stage view -->
      <div id="np-panel-stage" style="display:grid;gap:0.85rem;grid-template-columns:minmax(140px,180px) 1fr;align-items:center">
        <div id="np-cover-box" style="aspect-ratio:1/1;border:3px solid var(--bh-border);background:var(--bh-bg);display:grid;place-items:center;overflow:hidden">
          <span class="bh-shape-triangle" style="transform:scale(2)"></span>
        </div>
        <div style="display:flex;flex-direction:column;gap:0.65rem;min-width:0">
          <canvas id="np-viz-canvas" style="width:100%;height:110px;border:2.5px solid var(--bh-border);background:var(--bh-bg);display:block"></canvas>
          <div id="np-live-lyric" class="bh-pill" style="white-space:normal;line-height:1.35">Geen gesynchroniseerde tekst geladen.</div>
        </div>
      </div>

      <!-- Synced Lyrics view -->
      <div id="np-panel-lyrics" hidden style="display:flex;flex-direction:column;gap:0.6rem">
        <div style="display:flex;gap:0.4rem;flex-wrap:wrap;align-items:center;justify-content:space-between">
          <div style="display:flex;gap:0.4rem;flex-wrap:wrap">
            <button type="button" class="bh-btn bh-btn-blue bh-btn-sm" id="np-fetch-lrclib">Zoek via LRCLIB</button>
            <button type="button" class="bh-btn bh-btn-sm" id="np-resume-sync" hidden>Hervat sync</button>
          </div>
          <div style="display:flex;gap:0.3rem;align-items:center">
            <button type="button" class="bh-btn bh-btn-sm" id="np-font-dec" aria-label="Tekst kleiner">A−</button>
            <span id="np-font-label" class="font-mono-tech" style="font-size:0.75rem">18px</span>
            <button type="button" class="bh-btn bh-btn-sm" id="np-font-inc" aria-label="Tekst groter">A+</button>
          </div>
        </div>
        <div id="np-lyrics-scroll" class="lyrics-scroll"></div>
      </div>

      <!-- LRC Editor view -->
      <div id="np-panel-lrc-edit" hidden style="display:flex;flex-direction:column;gap:0.6rem">
        <div style="display:flex;gap:0.4rem;flex-wrap:wrap">
          <button type="button" class="bh-btn bh-btn-yellow bh-btn-sm" id="np-stamp-btn">■ Stamp tijd [mm:ss.xx]</button>
          <label class="bh-btn bh-btn-sm" style="cursor:pointer">
            Import .lrc / .txt
            <input type="file" id="np-lrc-file" accept=".lrc,.txt,text/plain" hidden />
          </label>
          <button type="button" class="bh-btn bh-btn-blue bh-btn-sm" id="np-save-lrc-btn">Opslaan</button>
        </div>
        <textarea id="np-lrc-textarea" class="bh-textarea" rows="9" placeholder="[00:12.50] Eerste regel van de tekst..."></textarea>
      </div>

      <!-- Seek + Transport -->
      <div style="display:flex;flex-direction:column;gap:0.45rem;padding-top:0.5rem;border-top:2.5px solid var(--bh-border)">
        <input type="range" id="np-seek" class="bh-range bh-range-blue" min="0" max="100" step="0.1" value="0" aria-label="Tijdlijn" />
        <div style="display:flex;justify-content:space-between;font-size:0.78rem" class="font-mono-tech">
          <span id="np-cur">0:00</span>
          <span id="np-sleep-badge" style="color:var(--bh-red);font-weight:700"></span>
          <span id="np-dur">0:00</span>
        </div>
        <div style="display:flex;align-items:center;justify-content:center;gap:0.55rem;flex-wrap:wrap;margin-top:0.25rem">
          <button type="button" class="bh-btn bh-btn-sm" id="np-shuffle">Shuffle: Uit</button>
          <button type="button" class="bh-btn bh-btn-sm" id="np-prev" aria-label="Vorige">⏮</button>
          <button type="button" class="bh-btn bh-btn-blue" id="np-play" style="min-width:110px">▶ Speel</button>
          <button type="button" class="bh-btn bh-btn-sm" id="np-next" aria-label="Volgende">⏭</button>
          <button type="button" class="bh-btn bh-btn-sm" id="np-repeat">Repeat: Uit</button>
        </div>
      </div>
    </div>
  `;

  host.appendChild(dlg);
  attachLightDismissFallback(dlg);

  const titleEl = dlg.querySelector('#np-title') as HTMLElement;
  const artistEl = dlg.querySelector('#np-artist') as HTMLElement;
  const coverBox = dlg.querySelector('#np-cover-box') as HTMLElement;
  const vizCanvas = dlg.querySelector('#np-viz-canvas') as HTMLCanvasElement;
  const liveLyricEl = dlg.querySelector('#np-live-lyric') as HTMLElement;
  const lyricsScroll = dlg.querySelector('#np-lyrics-scroll') as HTMLElement;
  const lrcTextarea = dlg.querySelector('#np-lrc-textarea') as HTMLTextAreaElement;

  const panelStage = dlg.querySelector('#np-panel-stage') as HTMLElement;
  const panelLyrics = dlg.querySelector('#np-panel-lyrics') as HTMLElement;
  const panelEdit = dlg.querySelector('#np-panel-lrc-edit') as HTMLElement;

  const tabStage = dlg.querySelector('#np-tab-stage') as HTMLButtonElement;
  const tabLyrics = dlg.querySelector('#np-tab-lyrics') as HTMLButtonElement;
  const tabEdit = dlg.querySelector('#np-tab-lrc-edit') as HTMLButtonElement;

  const seekEl = dlg.querySelector('#np-seek') as HTMLInputElement;
  const curEl = dlg.querySelector('#np-cur') as HTMLElement;
  const durEl = dlg.querySelector('#np-dur') as HTMLElement;
  const sleepBadgeEl = dlg.querySelector('#np-sleep-badge') as HTMLElement;

  const playBtn = dlg.querySelector('#np-play') as HTMLButtonElement;
  const shuffleBtn = dlg.querySelector('#np-shuffle') as HTMLButtonElement;
  const repeatBtn = dlg.querySelector('#np-repeat') as HTMLButtonElement;
  const vizToggleBtn = dlg.querySelector('#np-viz-toggle') as HTMLButtonElement;
  const wakeBtn = dlg.querySelector('#np-wakelock-btn') as HTMLButtonElement;
  const rateSelect = dlg.querySelector('#np-rate-select') as HTMLSelectElement;
  const sleepSelect = dlg.querySelector('#np-sleep-select') as HTMLSelectElement;
  const resumeSyncBtn = dlg.querySelector('#np-resume-sync') as HTMLButtonElement;
  const fontLabel = dlg.querySelector('#np-font-label') as HTMLElement;

  let activeTab: 'stage' | 'lyrics' | 'edit' = 'stage';
  let fontSize = 18;
  let coverUrl: string | null = null;
  let renderedTrackId: string | null = null;
  let parsed = parseLyrics('');
  let activeLineIdx = -1;
  let manualScrollUntil = 0;
  let isSeeking = false;
  let editingTrack: TrackRecord | null = null;

  const switchTab = (tab: 'stage' | 'lyrics' | 'edit') => {
    activeTab = tab;
    panelStage.hidden = tab !== 'stage';
    panelLyrics.hidden = tab !== 'lyrics';
    panelEdit.hidden = tab !== 'edit';
    tabStage.setAttribute('aria-selected', String(tab === 'stage'));
    tabLyrics.setAttribute('aria-selected', String(tab === 'lyrics'));
    tabEdit.setAttribute('aria-selected', String(tab === 'edit'));
    if (tab === 'edit') {
      const tr = editingTrack ?? playback.getCurrentTrack();
      lrcTextarea.value = tr?.lyricsRaw ?? '';
    }
  };

  tabStage.addEventListener('click', () => switchTab('stage'));
  tabLyrics.addEventListener('click', () => switchTab('lyrics'));
  tabEdit.addEventListener('click', () => {
    editingTrack = playback.getCurrentTrack();
    switchTab('edit');
  });

  dlg.querySelector('#np-close')?.addEventListener('click', () => dlg.close());

  dlg.addEventListener('close', () => {
    playback.attachVisualizerCanvas(null);
  });

  dlg.querySelector('#np-open-editor')?.addEventListener('click', async () => {
    const tr = playback.getCurrentTrack();
    if (!tr) return;
    const blob = await getTrackAudio(tr.id);
    if (!blob) return;
    dlg.close();
    bus.emit('editor:load', {
      trackId: tr.id,
      blob,
      title: tr.title,
      fileName: tr.fileName,
      durationHint: tr.duration,
    });
  });

  dlg.querySelector('#np-play')?.addEventListener('click', () => void playback.togglePlay());
  dlg.querySelector('#np-prev')?.addEventListener('click', () => void playback.prev());
  dlg.querySelector('#np-next')?.addEventListener('click', () => void playback.next(false));
  shuffleBtn.addEventListener('click', () => playback.toggleShuffle());
  repeatBtn.addEventListener('click', () => playback.cycleRepeat());

  vizToggleBtn.addEventListener('click', () => {
    const on = playback.toggleViz();
    playback.attachVisualizerCanvas(on && dlg.open ? vizCanvas : null);
  });

  wakeBtn.addEventListener('click', () => void playback.toggleWakeLock());

  rateSelect.addEventListener('change', () => {
    playback.setRate(Number(rateSelect.value));
  });

  sleepSelect.addEventListener('change', () => {
    const val = sleepSelect.value;
    if (val === 'off' || val === 'end') playback.setSleepTimer(val);
    else playback.setSleepTimer(Number(val));
  });

  seekEl.addEventListener('pointerdown', () => {
    isSeeking = true;
  });
  seekEl.addEventListener('input', () => {
    curEl.textContent = formatDuration(Number(seekEl.value));
  });
  seekEl.addEventListener('change', () => {
    isSeeking = false;
    playback.seekTo(Number(seekEl.value));
  });

  lyricsScroll.addEventListener('scroll', () => {
    if (parsed.synced) {
      manualScrollUntil = Date.now() + 6000;
      resumeSyncBtn.hidden = false;
    }
  });

  resumeSyncBtn.addEventListener('click', () => {
    manualScrollUntil = 0;
    resumeSyncBtn.hidden = true;
    scrollActiveLyricIntoView();
  });

  dlg.querySelector('#np-font-dec')?.addEventListener('click', () => {
    fontSize = Math.max(14, fontSize - 2);
    fontLabel.textContent = `${fontSize}px`;
    lyricsScroll.style.fontSize = `${fontSize}px`;
  });

  dlg.querySelector('#np-font-inc')?.addEventListener('click', () => {
    fontSize = Math.min(34, fontSize + 2);
    fontLabel.textContent = `${fontSize}px`;
    lyricsScroll.style.fontSize = `${fontSize}px`;
  });

  dlg.querySelector('#np-fetch-lrclib')?.addEventListener('click', async () => {
    const tr = playback.getCurrentTrack();
    if (!tr) return;
    bus.emit('toast:show', { message: `Lyrics zoeken op LRCLIB voor "${tr.title}"...`, tone: 'info' });
    try {
      const res = await fetchLyricsFromLrcLib({
        title: tr.title,
        artist: tr.artist,
        album: tr.album,
        duration: tr.duration,
      });
      if (!res || (!res.syncedLyrics && !res.plainLyrics)) {
        bus.emit('toast:show', { message: 'Geen lyrics gevonden op LRCLIB.', tone: 'warn' });
        return;
      }
      const raw = res.syncedLyrics ?? res.plainLyrics ?? '';
      const updated: TrackRecord = {
        ...tr,
        lyricsRaw: raw,
        lyricsSynced: Boolean(res.syncedLyrics),
      };
      await updateTrack(updated);
      onTrackUpdated(updated);
      renderLyricsForTrack(updated);
      bus.emit('toast:show', {
        message: res.syncedLyrics ? 'Gesynchroniseerde lyrics opgeslagen.' : 'Tekst opgeslagen (niet gesynchroniseerd).',
        tone: 'success',
      });
    } catch {
      bus.emit('toast:show', { message: 'LRCLIB is nu niet bereikbaar (offline of time-out).', tone: 'warn' });
    }
  });

  dlg.querySelector('#np-stamp-btn')?.addEventListener('click', () => {
    const stamp = `[${formatLRCTime(playback.audio.currentTime || 0)}] `;
    const val = lrcTextarea.value;
    const pos = lrcTextarea.selectionStart;
    const lineStart = val.lastIndexOf('\n', pos - 1) + 1;
    const lineEndIdx = val.indexOf('\n', pos);
    const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
    const lineText = val.slice(lineStart, lineEnd).replace(/^\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]\s*/, '');
    const nextVal = `${val.slice(0, lineStart)}${stamp}${lineText}${val.slice(lineEnd)}`;
    lrcTextarea.value = nextVal;
    const nextLinePos = lineStart + stamp.length + lineText.length + 1;
    lrcTextarea.focus();
    lrcTextarea.setSelectionRange(Math.min(nextVal.length, nextLinePos), Math.min(nextVal.length, nextLinePos));
  });

  const lrcFileInput = dlg.querySelector('#np-lrc-file') as HTMLInputElement;
  lrcFileInput.addEventListener('change', async () => {
    const file = lrcFileInput.files?.[0];
    if (!file) return;
    lrcTextarea.value = await readTextFile(file);
    lrcFileInput.value = '';
  });

  dlg.querySelector('#np-save-lrc-btn')?.addEventListener('click', async () => {
    const tr = editingTrack ?? playback.getCurrentTrack();
    if (!tr) return;
    const raw = lrcTextarea.value.trim();
    const p = parseLyrics(raw);
    const updated: TrackRecord = { ...tr, lyricsRaw: raw, lyricsSynced: p.synced };
    await updateTrack(updated);
    onTrackUpdated(updated);
    renderLyricsForTrack(updated);
    switchTab('lyrics');
    bus.emit('toast:show', { message: 'Songtekst opgeslagen.', tone: 'success' });
  });

  function renderLyricsForTrack(track: TrackRecord): void {
    parsed = parseLyrics(track.lyricsRaw);
    activeLineIdx = -1;
    lyricsScroll.style.fontSize = `${fontSize}px`;
    if (parsed.lines.length === 0) {
      lyricsScroll.innerHTML = `<p style="color:var(--bh-muted);margin:0">Nog geen songtekst. Klik op <strong>Zoek via LRCLIB</strong> of open de <strong>LRC Editor</strong>.</p>`;
      liveLyricEl.textContent = 'Geen gesynchroniseerde tekst geladen.';
      return;
    }

    lyricsScroll.innerHTML = parsed.lines
      .map(
        (line, idx) =>
          `<button type="button" class="lyric-line" data-idx="${idx}" data-time="${line.time}">${escapeHtml(line.text || '♪')}</button>`,
      )
      .join('');

    lyricsScroll.querySelectorAll<HTMLButtonElement>('.lyric-line').forEach((btn) => {
      btn.addEventListener('click', () => {
        const t = Number(btn.dataset.time);
        if (t >= 0) playback.seekTo(t);
      });
    });
  }

  function scrollActiveLyricIntoView(): void {
    const el = lyricsScroll.querySelector<HTMLElement>(`.lyric-line[data-idx="${activeLineIdx}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function syncUi(): void {
    const tr = playback.getCurrentTrack();
    if (!tr) return;

    titleEl.textContent = tr.title;
    artistEl.textContent = tr.artist;

    if (renderedTrackId !== tr.id) {
      renderedTrackId = tr.id;
      if (coverUrl) URL.revokeObjectURL(coverUrl);
      coverUrl = tr.artwork ? URL.createObjectURL(tr.artwork) : null;
      if (coverUrl) {
        coverBox.innerHTML = `<img src="${coverUrl}" alt="Cover" style="width:100%;height:100%;object-fit:cover" />`;
      } else {
        coverBox.innerHTML = `<span class="bh-shape-triangle" style="transform:scale(2.2)"></span>`;
      }
      renderLyricsForTrack(tr);
    }

    const dur = Number.isFinite(playback.audio.duration) ? playback.audio.duration : tr.duration;
    const cur = playback.audio.currentTime || 0;
    if (!isSeeking) {
      seekEl.max = String(Math.max(1, dur));
      seekEl.value = String(cur);
      curEl.textContent = formatDuration(cur);
    }
    durEl.textContent = formatDuration(dur);
    playBtn.textContent = playback.isPlaying() ? '⏸ Pauze' : '▶ Speel';
    shuffleBtn.textContent = playback.getShuffle() ? 'Shuffle: Aan' : 'Shuffle: Uit';
    const rep = playback.getRepeat();
    repeatBtn.textContent = rep === 'off' ? 'Repeat: Uit' : rep === 'all' ? 'Repeat: Alles' : 'Repeat: 1×';
    vizToggleBtn.textContent = playback.getVizEnabled() ? 'Viz: Aan' : 'Viz: Uit';
    wakeBtn.textContent = playback.isWakeLocked() ? 'Scherm aan: Aan' : 'Scherm aan: Uit';
    rateSelect.value = String(playback.getRate());
    const badge = playback.getSleepBadge();
    sleepBadgeEl.textContent = badge ? `Slaaptimer: ${badge}` : '';

    if (parsed.synced && parsed.lines.length > 0) {
      const idx = findActiveLine(parsed.lines, cur);
      if (idx !== activeLineIdx) {
        activeLineIdx = idx;
        lyricsScroll.querySelectorAll('.lyric-line').forEach((node, i) => {
          node.classList.toggle('is-active', i === idx);
        });
        const activeText = idx >= 0 ? parsed.lines[idx].text : '♪';
        liveLyricEl.textContent = activeText || '♪';
        if (activeTab === 'lyrics' && Date.now() > manualScrollUntil) {
          resumeSyncBtn.hidden = true;
          scrollActiveLyricIntoView();
        }
      }
    }
  }

  playback.onChange(syncUi);

  return {
    open: () => {
      if (!playback.getCurrentTrack()) return;
      editingTrack = playback.getCurrentTrack();
      syncUi();
      if (!dlg.open) dlg.showModal();
      if (playback.getVizEnabled()) playback.attachVisualizerCanvas(vizCanvas);
    },
    openLyricsEditorFor: (track: TrackRecord) => {
      editingTrack = track;
      if (!dlg.open) dlg.showModal();
      lrcTextarea.value = track.lyricsRaw;
      switchTab('edit');
    },
    refreshTrack: (track: TrackRecord) => {
      if (renderedTrackId === track.id) {
        renderLyricsForTrack(track);
      }
    },
  };
}
