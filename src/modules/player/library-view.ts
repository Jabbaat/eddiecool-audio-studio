import type { AppEventMap, PlaylistRecord, TrackRecord } from '../../core/types';
import type { EventBus } from '../../core/events';
import {
  createPlaylist,
  deletePlaylist,
  deleteTrack,
  findTrackByFingerprint,
  getAllPlaylists,
  getAllTracks,
  getTrackAudio,
  saveTrack,
  updatePlaylist,
  updateTrack,
} from '../../core/db';
import { formatBytes, formatDuration, getExtension, isAudioFile, newId, stripExtension } from '../../core/format';
import { extractAudioMetadata } from '../../core/metadata';
import { parseLyrics, readTextFile } from '../../core/lyrics';
import { fetchLyricsFromLrcLib } from '../../core/lrclib';
import { attachLightDismissFallback, escapeHtml, showConfirmDialog } from '../../ui/dom';
import type { PlaybackController } from './playback';
import type { NowPlayingController } from './now-playing';

export interface LibraryViewController {
  reload: () => Promise<void>;
  getTracks: () => TrackRecord[];
  openQueueDialog: () => void;
}

export function mountLibraryView(
  container: HTMLElement,
  playback: PlaybackController,
  nowPlaying: NowPlayingController,
  bus: EventBus<AppEventMap>,
): LibraryViewController {
  container.innerHTML = `
    <div class="bh-section-header">
      <h2 class="bh-module-title">
        <span class="bh-shape-triangle" aria-hidden="true"></span>
        <span>Speler &amp; Bibliotheek</span>
      </h2>
      <div style="display:flex;gap:0.5rem;flex-wrap:wrap">
        <label class="bh-btn bh-btn-blue" style="cursor:pointer">
          + Audio importeren
          <input type="file" id="player-import-input" accept="audio/*,.mp3,.wav,.flac,.m4a,.ogg,.opus,.aac,.lrc,.txt" multiple hidden />
        </label>
        <button type="button" class="bh-btn" id="player-queue-btn">Wachtrij</button>
        <button type="button" class="bh-btn bh-btn-yellow" id="player-np-btn">Nu speelt</button>
      </div>
    </div>

    <div class="bh-card bh-card-accent-blue" style="display:flex;flex-direction:column;gap:0.9rem">
      <div style="display:flex;flex-wrap:wrap;gap:0.65rem;align-items:center;justify-content:space-between">
        <div class="bh-seg-group" role="tablist">
          <button type="button" class="bh-seg-btn" id="tab-songs" role="tab" aria-selected="true">Nummers (0)</button>
          <button type="button" class="bh-seg-btn" id="tab-playlists" role="tab" aria-selected="false">Playlists (0)</button>
        </div>

        <div style="display:flex;gap:0.5rem;flex:1 1 220px;min-width:0;max-width:460px;flex-wrap:wrap">
          <input type="search" id="player-search" class="bh-input" style="flex:1 1 160px;min-width:0" placeholder="Zoek op titel, artiest of album..." aria-label="Zoek in bibliotheek" />
          <button type="button" class="bh-btn bh-btn-sm" id="player-new-playlist" style="white-space:nowrap">+ Playlist</button>
        </div>
      </div>

      <div id="player-import-progress" hidden style="display:flex;flex-direction:column;gap:0.35rem">
        <div class="font-mono-tech" id="player-import-label" style="font-size:0.78rem">Importeren...</div>
        <div class="progress-track"><div class="progress-fill" id="player-import-fill" style="background:var(--bh-blue)"></div></div>
      </div>

      <div id="player-dropzone" class="drop-zone" role="button" tabindex="0" aria-label="Sleep audiobestanden of klik om te kiezen">
        <strong>Sleep MP3, WAV, M4A, OGG, FLAC of .LRC hierheen</strong>
        <div class="font-mono-tech" style="font-size:0.76rem;color:var(--bh-muted);margin-top:0.25rem">
          Wordt lokaal opgeslagen in je gedeelde Studio-bibliotheek (IndexedDB)
        </div>
      </div>

      <div id="player-songs-view" class="track-list"></div>
      <div id="player-playlists-view" hidden></div>
    </div>

    <!-- Track Meta Edit Dialog -->
    <dialog id="track-edit-dialog" class="bh-dialog" closedby="any" aria-labelledby="track-edit-title">
      <div class="bh-dialog-head bh-bg-blue">
        <span class="bh-shape-triangle" style="border-left-color:#fff" aria-hidden="true"></span>
        <h3 id="track-edit-title" class="bh-dialog-title">Nummer bewerken</h3>
        <button type="button" class="bh-icon-btn" data-close-edit aria-label="Sluiten">✕</button>
      </div>
      <form id="track-edit-form" class="bh-dialog-body" style="display:flex;flex-direction:column;gap:0.7rem">
        <label>
          <span class="font-mono-tech" style="font-size:0.75rem">Titel</span>
          <input type="text" id="edit-track-title" class="bh-input" required />
        </label>
        <label>
          <span class="font-mono-tech" style="font-size:0.75rem">Artiest</span>
          <input type="text" id="edit-track-artist" class="bh-input" />
        </label>
        <label>
          <span class="font-mono-tech" style="font-size:0.75rem">Album</span>
          <input type="text" id="edit-track-album" class="bh-input" />
        </label>
        <div style="display:flex;justify-content:flex-end;gap:0.5rem;margin-top:0.3rem">
          <button type="button" class="bh-btn" data-close-edit>Annuleren</button>
          <button type="submit" class="bh-btn bh-btn-blue">Opslaan</button>
        </div>
      </form>
    </dialog>

    <!-- Up Next Queue Dialog -->
    <dialog id="queue-dialog" class="bh-dialog" closedby="any" aria-labelledby="queue-dialog-title">
      <div class="bh-dialog-head bh-bg-blue">
        <span class="bh-shape-triangle" style="border-left-color:#fff" aria-hidden="true"></span>
        <h3 id="queue-dialog-title" class="bh-dialog-title">Wachtrij (Up Next)</h3>
        <button type="button" class="bh-icon-btn" data-close-queue aria-label="Sluiten">✕</button>
      </div>
      <div class="bh-dialog-body" style="display:flex;flex-direction:column;gap:0.7rem;max-height:65dvh;overflow-y:auto">
        <div style="display:flex;gap:0.45rem;flex-wrap:wrap;justify-content:space-between">
          <button type="button" class="bh-btn bh-btn-sm" id="queue-clear-manual">Wis handmatige wachtrij</button>
          <button type="button" class="bh-btn bh-btn-yellow bh-btn-sm" id="queue-save-playlist">Opslaan als playlist</button>
        </div>
        <div id="queue-list" class="track-list"></div>
      </div>
    </dialog>

    <!-- Playlist Create / Add Tracks Dialog -->
    <dialog id="playlist-dialog" class="bh-dialog" closedby="any" aria-labelledby="playlist-dialog-title">
      <div class="bh-dialog-head bh-bg-yellow">
        <span class="bh-shape-square" aria-hidden="true"></span>
        <h3 id="playlist-dialog-title" class="bh-dialog-title">Afspeellijst</h3>
        <button type="button" class="bh-icon-btn" data-close-pl aria-label="Sluiten">✕</button>
      </div>
      <form id="playlist-form" class="bh-dialog-body" style="display:flex;flex-direction:column;gap:0.75rem">
        <label>
          <span class="font-mono-tech" style="font-size:0.75rem">Naam afspeellijst</span>
          <input type="text" id="playlist-name-input" class="bh-input" placeholder="Bijv. Studio Mix" required />
        </label>
        <div id="playlist-picker-list" style="max-height:220px;overflow-y:auto;display:flex;flex-direction:column;gap:0.35rem"></div>
        <div style="display:flex;justify-content:flex-end;gap:0.5rem">
          <button type="button" class="bh-btn" data-close-pl>Annuleren</button>
          <button type="submit" class="bh-btn bh-btn-blue">Opslaan</button>
        </div>
      </form>
    </dialog>
  `;

  const importInput = container.querySelector('#player-import-input') as HTMLInputElement;
  const dropzone = container.querySelector('#player-dropzone') as HTMLElement;
  const searchInput = container.querySelector('#player-search') as HTMLInputElement;
  const tabSongs = container.querySelector('#tab-songs') as HTMLButtonElement;
  const tabPlaylists = container.querySelector('#tab-playlists') as HTMLButtonElement;
  const songsView = container.querySelector('#player-songs-view') as HTMLElement;
  const playlistsView = container.querySelector('#player-playlists-view') as HTMLElement;
  const importProgWrap = container.querySelector('#player-import-progress') as HTMLElement;
  const importProgLabel = container.querySelector('#player-import-label') as HTMLElement;
  const importProgFill = container.querySelector('#player-import-fill') as HTMLElement;

  const editDlg = container.querySelector('#track-edit-dialog') as HTMLDialogElement;
  const editForm = container.querySelector('#track-edit-form') as HTMLFormElement;
  const editTitleInput = container.querySelector('#edit-track-title') as HTMLInputElement;
  const editArtistInput = container.querySelector('#edit-track-artist') as HTMLInputElement;
  const editAlbumInput = container.querySelector('#edit-track-album') as HTMLInputElement;

  const queueDlg = container.querySelector('#queue-dialog') as HTMLDialogElement;
  const queueList = container.querySelector('#queue-list') as HTMLElement;

  const plDlg = container.querySelector('#playlist-dialog') as HTMLDialogElement;
  const plForm = container.querySelector('#playlist-form') as HTMLFormElement;
  const plNameInput = container.querySelector('#playlist-name-input') as HTMLInputElement;
  const plPickerList = container.querySelector('#playlist-picker-list') as HTMLElement;

  attachLightDismissFallback(editDlg);
  attachLightDismissFallback(queueDlg);
  attachLightDismissFallback(plDlg);

  container.querySelectorAll('[data-close-edit]').forEach((b) => b.addEventListener('click', () => editDlg.close()));
  container.querySelectorAll('[data-close-queue]').forEach((b) => b.addEventListener('click', () => queueDlg.close()));
  container.querySelectorAll('[data-close-pl]').forEach((b) => b.addEventListener('click', () => plDlg.close()));

  let tracks: TrackRecord[] = [];
  let playlists: PlaylistRecord[] = [];
  let viewTab: 'songs' | 'playlists' = 'songs';
  let activePlaylistId: string | null = null;
  let searchQuery = '';
  let editingTrackId: string | null = null;
  let editingPlaylistId: string | null = null;

  // Managed thumbnail object URLs (fixes cover leak & track-menu wrong cover bug!)
  const thumbUrls = new Map<string, string>();

  function getThumbUrl(track: TrackRecord): string | null {
    if (!track.thumb) return null;
    let url = thumbUrls.get(track.id);
    if (!url) {
      url = URL.createObjectURL(track.thumb);
      thumbUrls.set(track.id, url);
    }
    return url;
  }

  function pruneThumbUrls(validIds: Set<string>): void {
    for (const [id, url] of thumbUrls.entries()) {
      if (!validIds.has(id)) {
        URL.revokeObjectURL(url);
        thumbUrls.delete(id);
      }
    }
  }

  function switchTab(tab: 'songs' | 'playlists'): void {
    viewTab = tab;
    tabSongs.setAttribute('aria-selected', String(tab === 'songs'));
    tabPlaylists.setAttribute('aria-selected', String(tab === 'playlists'));
    songsView.hidden = tab !== 'songs';
    playlistsView.hidden = tab !== 'playlists';
    if (tab === 'playlists') renderPlaylists();
    else renderSongs();
  }

  tabSongs.addEventListener('click', () => switchTab('songs'));
  tabPlaylists.addEventListener('click', () => switchTab('playlists'));

  searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value.trim().toLowerCase();
    renderSongs();
    renderPlaylists();
  });

  container.querySelector('#player-np-btn')?.addEventListener('click', () => {
    if (!playback.getCurrentTrack()) {
      bus.emit('toast:show', { message: 'Kies eerst een nummer om af te spelen.', tone: 'warn' });
      return;
    }
    nowPlaying.open();
  });

  container.querySelector('#player-queue-btn')?.addEventListener('click', () => openQueueDialog());
  container.querySelector('#player-new-playlist')?.addEventListener('click', () => openPlaylistDialog(null));

  dropzone.addEventListener('click', () => importInput.click());
  dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      importInput.click();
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
    if (e.dataTransfer?.files?.length) {
      void importFiles(Array.from(e.dataTransfer.files));
    }
  });

  importInput.addEventListener('change', () => {
    if (importInput.files?.length) {
      void importFiles(Array.from(importInput.files));
      importInput.value = '';
    }
  });

  async function importFiles(files: File[]): Promise<void> {
    const audioFiles: File[] = [];
    const lyricFiles = new Map<string, File>();

    for (const f of files) {
      const ext = getExtension(f.name);
      if (ext === 'lrc' || ext === 'txt') {
        const key = stripExtension(f.name).toLowerCase();
        // Prefer .lrc over .txt
        if (!lyricFiles.has(key) || ext === 'lrc') {
          lyricFiles.set(key, f);
        }
      } else if (isAudioFile(f)) {
        audioFiles.push(f);
      }
    }

    if (audioFiles.length === 0 && lyricFiles.size === 0) {
      bus.emit('toast:show', { message: 'Geen ondersteunde audio- of lyricsbestanden geselecteerd.', tone: 'warn' });
      return;
    }

    importProgWrap.hidden = false;
    let importedCount = 0;
    let skippedDup = 0;
    let attachedLyrics = 0;

    try {
      for (let i = 0; i < audioFiles.length; i++) {
        const file = audioFiles[i];
        const pct = Math.round(((i + 0.5) / Math.max(1, audioFiles.length)) * 100);
        importProgLabel.textContent = `Importeren (${i + 1}/${audioFiles.length}): ${file.name}`;
        importProgFill.style.width = `${pct}%`;

        if (file.size === 0) continue;
        const fp = `${file.name}|${file.size}`;
        const existing = await findTrackByFingerprint(fp);
        if (existing) {
          skippedDup++;
          continue;
        }

        const meta = await extractAudioMetadata(file, file.name);
        const sidecar = lyricFiles.get(stripExtension(file.name).toLowerCase());
        let lyricsRaw = meta.lyricsRaw;
        let lyricsSynced = meta.lyricsSynced;
        if (sidecar) {
          const text = await readTextFile(sidecar);
          const p = parseLyrics(text);
          if (p.lines.length > 0) {
            lyricsRaw = p.raw;
            lyricsSynced = p.synced;
            lyricFiles.delete(stripExtension(file.name).toLowerCase());
          }
        }

        const track: TrackRecord = {
          id: newId(),
          title: meta.title,
          artist: meta.artist,
          album: meta.album,
          duration: meta.duration,
          fileName: file.name,
          mime: meta.mime,
          size: file.size,
          fingerprint: fp,
          addedAt: Date.now(),
          artwork: meta.artwork,
          thumb: meta.thumb,
          lyricsRaw,
          lyricsSynced,
          source: 'import',
        };

        await saveTrack(track, file);
        importedCount++;

        // Gentle background LRCLIB auto-fetch when track has no lyrics yet
        if (!track.lyricsRaw && navigator.onLine) {
          void fetchLyricsFromLrcLib({
            title: track.title,
            artist: track.artist,
            album: track.album,
            duration: track.duration,
          })
            .then(async (hit) => {
              if (!hit || (!hit.syncedLyrics && !hit.plainLyrics)) return;
              const updated: TrackRecord = {
                ...track,
                lyricsRaw: hit.syncedLyrics ?? hit.plainLyrics ?? '',
                lyricsSynced: Boolean(hit.syncedLyrics),
              };
              await updateTrack(updated);
              await reload();
              nowPlaying.refreshTrack(updated);
            })
            .catch(() => undefined);
        }
      }

      // Attach leftover sidecar lyrics to existing tracks by filename match
      if (lyricFiles.size > 0) {
        const currentTracks = await getAllTracks();
        for (const [baseKey, lrcFile] of lyricFiles.entries()) {
          const match = currentTracks.find((t) => stripExtension(t.fileName).toLowerCase() === baseKey);
          if (match) {
            const text = await readTextFile(lrcFile);
            const p = parseLyrics(text);
            if (p.lines.length > 0) {
              await updateTrack({ ...match, lyricsRaw: p.raw, lyricsSynced: p.synced });
              attachedLyrics++;
            }
          }
        }
      }

      importProgFill.style.width = '100%';
      await reload();
      bus.emit('library:changed', { reason: 'import' });

      const parts: string[] = [];
      if (importedCount > 0) parts.push(`${importedCount} nummer(s) geïmporteerd`);
      if (attachedLyrics > 0) parts.push(`${attachedLyrics} lyrics gekoppeld`);
      if (skippedDup > 0) parts.push(`${skippedDup} duplicaat overgeslagen`);
      if (parts.length > 0) {
        bus.emit('toast:show', { message: parts.join(' · '), tone: 'success' });
      }
    } catch (err) {
      bus.emit('error:show', { error: err, context: 'Importeren' });
    } finally {
      importProgWrap.hidden = true;
      importProgFill.style.width = '0%';
    }
  }

  function filterTracks(list: TrackRecord[]): TrackRecord[] {
    if (!searchQuery) return list;
    return list.filter(
      (t) =>
        t.title.toLowerCase().includes(searchQuery) ||
        t.artist.toLowerCase().includes(searchQuery) ||
        t.album.toLowerCase().includes(searchQuery) ||
        t.fileName.toLowerCase().includes(searchQuery),
    );
  }

  function renderTrackRow(track: TrackRecord, contextIds: string[], playlistIdForRemove?: string): string {
    const thumb = getThumbUrl(track);
    const active = playback.getCurrentTrack()?.id === track.id;
    const badge =
      track.source === 'ripper'
        ? '<span class="bh-pill" style="border-color:var(--bh-red);padding:0 5px">RIP</span>'
        : track.source === 'editor'
          ? '<span class="bh-pill" style="border-color:var(--bh-yellow);padding:0 5px">EDIT</span>'
          : '';
    const lrcBadge = track.lyricsRaw ? '<span class="bh-pill" style="padding:0 5px">LRC</span>' : '';

    return `
      <div class="track-row ${active ? 'is-active' : ''}" data-track-id="${escapeHtml(track.id)}" data-ctx="${escapeHtml(contextIds.join(','))}">
        <div class="track-art">
          ${thumb ? `<img src="${thumb}" alt="" loading="lazy" />` : `<span class="bh-shape-triangle" aria-hidden="true"></span>`}
        </div>
        <div class="track-meta" data-action="play">
          <div class="track-title">${escapeHtml(track.title)}</div>
          <div class="track-sub">${escapeHtml(track.artist)} · ${formatDuration(track.duration)} · ${formatBytes(track.size)} ${badge} ${lrcBadge}</div>
        </div>
        <div class="track-actions">
          <button type="button" class="bh-btn bh-btn-sm bh-btn-yellow" data-action="editor" title="Open in Audio Editor">■ Edit</button>
          <button type="button" class="bh-btn bh-btn-sm" data-action="queue" title="Voeg toe aan wachtrij">+ Rij</button>
          <button type="button" class="bh-btn bh-btn-sm" data-action="meta" title="Bewerk titel/artiest">✎</button>
          ${
            playlistIdForRemove
              ? `<button type="button" class="bh-btn bh-btn-sm bh-btn-red" data-action="pl-remove" data-pl-id="${escapeHtml(playlistIdForRemove)}" title="Uit playlist verwijderen">✕</button>`
              : `<button type="button" class="bh-btn bh-btn-sm bh-btn-red" data-action="delete" title="Verwijder nummer">🗑</button>`
          }
        </div>
      </div>
    `;
  }

  function bindTrackRowActions(scope: HTMLElement): void {
    scope.querySelectorAll<HTMLElement>('.track-row').forEach((row) => {
      const id = row.dataset.trackId;
      if (!id) return;
      const track = tracks.find((t) => t.id === id);
      if (!track) return;
      const ctxIds = (row.dataset.ctx || '').split(',').filter(Boolean);

      row.querySelector('[data-action="play"]')?.addEventListener('click', () => {
        void playback.playFromList(ctxIds.length ? ctxIds : tracks.map((t) => t.id), track.id);
      });

      row.querySelector('[data-action="editor"]')?.addEventListener('click', async () => {
        const blob = await getTrackAudio(track.id);
        if (!blob) return;
        bus.emit('editor:load', {
          trackId: track.id,
          blob,
          title: track.title,
          fileName: track.fileName,
          durationHint: track.duration,
        });
      });

      row.querySelector('[data-action="queue"]')?.addEventListener('click', () => {
        playback.addToQueue(track.id);
        bus.emit('toast:show', { message: `"${track.title}" toegevoegd aan wachtrij.`, tone: 'info' });
      });

      row.querySelector('[data-action="meta"]')?.addEventListener('click', () => {
        editingTrackId = track.id;
        editTitleInput.value = track.title;
        editArtistInput.value = track.artist;
        editAlbumInput.value = track.album;
        editDlg.showModal();
      });

      row.querySelector('[data-action="pl-remove"]')?.addEventListener('click', async (e) => {
        const plId = (e.currentTarget as HTMLElement).dataset.plId;
        const pl = playlists.find((p) => p.id === plId);
        if (!pl) return;
        pl.trackIds = pl.trackIds.filter((tid) => tid !== track.id);
        await updatePlaylist(pl);
        await reload();
        bus.emit('toast:show', { message: 'Nummer uit playlist verwijderd.', tone: 'info' });
      });

      row.querySelector('[data-action="delete"]')?.addEventListener('click', async () => {
        const ok = await showConfirmDialog(
          'Nummer verwijderen',
          `Weet je zeker dat je "${track.title}" wilt verwijderen uit de bibliotheek en alle playlists?`,
          'Verwijderen',
        );
        if (!ok) return;
        await deleteTrack(track.id);
        await reload();
        bus.emit('library:changed', { reason: 'delete', trackId: track.id });
        bus.emit('toast:show', { message: `"${track.title}" verwijderd.`, tone: 'info' });
      });
    });
  }

  function renderSongs(): void {
    tabSongs.textContent = `Nummers (${tracks.length})`;
    const filtered = filterTracks(tracks);
    if (filtered.length === 0) {
      songsView.innerHTML = `<div style="padding:1rem;border:2px solid var(--bh-border);background:var(--bh-bg);color:var(--bh-muted)">
        ${tracks.length === 0 ? 'Je bibliotheek is nog leeg. Importeer audiobestanden of rip een video in de Ripper.' : 'Geen nummers gevonden voor deze zoekopdracht.'}
      </div>`;
      return;
    }

    const ids = filtered.map((t) => t.id);
    songsView.innerHTML = filtered.map((t) => renderTrackRow(t, ids)).join('');
    bindTrackRowActions(songsView);
  }

  function renderPlaylists(): void {
    tabPlaylists.textContent = `Playlists (${playlists.length})`;

    if (activePlaylistId) {
      const pl = playlists.find((p) => p.id === activePlaylistId);
      if (!pl) {
        activePlaylistId = null;
      } else {
        const plTracks = filterTracks(
          pl.trackIds.map((id) => tracks.find((t) => t.id === id)).filter((t): t is TrackRecord => Boolean(t)),
        );
        const ids = plTracks.map((t) => t.id);
        playlistsView.innerHTML = `
          <div style="display:flex;flex-wrap:wrap;gap:0.5rem;align-items:center;justify-content:space-between;margin-bottom:0.75rem">
            <div style="display:flex;align-items:center;gap:0.5rem">
              <button type="button" class="bh-btn bh-btn-sm" id="pl-back">← Terug</button>
              <strong style="font-size:1.05rem">${escapeHtml(pl.name)}</strong>
              <span class="bh-pill">${plTracks.length} nummers</span>
            </div>
            <div style="display:flex;gap:0.4rem;flex-wrap:wrap">
              <button type="button" class="bh-btn bh-btn-blue bh-btn-sm" id="pl-play-all">▶ Speel</button>
              <button type="button" class="bh-btn bh-btn-sm" id="pl-shuffle-all">Shuffle</button>
              <button type="button" class="bh-btn bh-btn-sm" id="pl-edit-btn">Bewerk</button>
              <button type="button" class="bh-btn bh-btn-red bh-btn-sm" id="pl-delete-btn">Verwijder</button>
            </div>
          </div>
          <div class="track-list" id="pl-detail-list">
            ${
              plTracks.length
                ? plTracks.map((t) => renderTrackRow(t, ids, pl.id)).join('')
                : '<p style="color:var(--bh-muted)">Deze playlist heeft nog geen nummers. Klik op Bewerk om nummers toe te voegen.</p>'
            }
          </div>
        `;

        playlistsView.querySelector('#pl-back')?.addEventListener('click', () => {
          activePlaylistId = null;
          renderPlaylists();
        });
        playlistsView.querySelector('#pl-play-all')?.addEventListener('click', () => {
          if (ids.length) void playback.playFromList(ids, ids[0], false);
        });
        playlistsView.querySelector('#pl-shuffle-all')?.addEventListener('click', () => {
          if (ids.length) void playback.playFromList(ids, ids[0], true);
        });
        playlistsView.querySelector('#pl-edit-btn')?.addEventListener('click', () => openPlaylistDialog(pl));
        playlistsView.querySelector('#pl-delete-btn')?.addEventListener('click', async () => {
          const ok = await showConfirmDialog(
            'Playlist verwijderen',
            `Playlist "${pl.name}" verwijderen? De nummers blijven in je bibliotheek staan.`,
            'Verwijderen',
          );
          if (!ok) return;
          await deletePlaylist(pl.id);
          activePlaylistId = null;
          await reload();
        });

        const detailList = playlistsView.querySelector('#pl-detail-list') as HTMLElement | null;
        if (detailList) bindTrackRowActions(detailList);
        return;
      }
    }

    const filteredPl = searchQuery
      ? playlists.filter((p) => p.name.toLowerCase().includes(searchQuery))
      : playlists;

    if (filteredPl.length === 0) {
      playlistsView.innerHTML = `<div style="padding:1rem;border:2px solid var(--bh-border);background:var(--bh-bg);color:var(--bh-muted)">
        Nog geen playlists. Klik op <strong>+ Playlist</strong> om er één aan te maken.
      </div>`;
      return;
    }

    const bauhausColors = ['#1D4ED8', '#D62828', '#F2B705', '#111111'];
    playlistsView.innerHTML = `<div class="playlist-grid">${filteredPl
      .map((pl) => {
        const thumbs = pl.trackIds
          .map((id) => tracks.find((t) => t.id === id))
          .filter((t): t is TrackRecord => Boolean(t))
          .slice(0, 4);
        const cells = [0, 1, 2, 3]
          .map((idx) => {
            const tr = thumbs[idx];
            const url = tr ? getThumbUrl(tr) : null;
            if (url) return `<div class="mosaic-cell"><img src="${url}" alt="" /></div>`;
            return `<div class="mosaic-cell" style="background:${bauhausColors[idx]}"></div>`;
          })
          .join('');
        return `
          <div class="playlist-card">
            <div class="mosaic-cover">${cells}</div>
            <div style="font-weight:800">${escapeHtml(pl.name)}</div>
            <div class="font-mono-tech" style="font-size:0.74rem;color:var(--bh-muted)">${pl.trackIds.length} nummers</div>
            <div style="display:flex;gap:0.4rem">
              <button type="button" class="bh-btn bh-btn-blue bh-btn-sm" data-open-pl="${escapeHtml(pl.id)}">Open</button>
              <button type="button" class="bh-btn bh-btn-sm" data-edit-pl="${escapeHtml(pl.id)}">Bewerk</button>
            </div>
          </div>
        `;
      })
      .join('')}</div>`;

    playlistsView.querySelectorAll<HTMLElement>('[data-open-pl]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activePlaylistId = btn.dataset.openPl ?? null;
        renderPlaylists();
      });
    });
    playlistsView.querySelectorAll<HTMLElement>('[data-edit-pl]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pl = playlists.find((p) => p.id === btn.dataset.editPl);
        if (pl) openPlaylistDialog(pl);
      });
    });
  }

  function openPlaylistDialog(pl: PlaylistRecord | null): void {
    editingPlaylistId = pl?.id ?? null;
    plNameInput.value = pl?.name ?? '';
    const selected = new Set(pl?.trackIds ?? []);
    plPickerList.innerHTML =
      tracks.length === 0
        ? '<p style="color:var(--bh-muted);margin:0">Importeer eerst nummers om ze te selecteren.</p>'
        : tracks
            .map(
              (t) => `
            <label style="display:flex;align-items:center;gap:0.5rem;padding:0.35rem 0.5rem;border:1.5px solid var(--bh-border);background:var(--bh-bg);cursor:pointer">
              <input type="checkbox" value="${escapeHtml(t.id)}" ${selected.has(t.id) ? 'checked' : ''} />
              <span style="font-weight:600;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(t.title)}</span>
              <span class="font-mono-tech" style="font-size:0.72rem;color:var(--bh-muted)">${formatDuration(t.duration)}</span>
            </label>
          `,
            )
            .join('');
    plDlg.showModal();
  }

  plForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = plNameInput.value.trim();
    if (!name) return;
    const pickedIds = Array.from(plPickerList.querySelectorAll<HTMLInputElement>('input:checked')).map((i) => i.value);
    if (editingPlaylistId) {
      const existing = playlists.find((p) => p.id === editingPlaylistId);
      if (existing) {
        existing.name = name;
        existing.trackIds = pickedIds;
        await updatePlaylist(existing);
      }
    } else {
      await createPlaylist(name, pickedIds);
    }
    plDlg.close();
    await reload();
    bus.emit('library:changed', { reason: 'playlist' });
    bus.emit('toast:show', { message: `Playlist "${name}" opgeslagen.`, tone: 'success' });
  });

  editForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const tr = tracks.find((t) => t.id === editingTrackId);
    if (!tr) return;
    const updated: TrackRecord = {
      ...tr,
      title: editTitleInput.value.trim() || tr.title,
      artist: editArtistInput.value.trim() || 'Onbekende artiest',
      album: editAlbumInput.value.trim(),
    };
    await updateTrack(updated);
    editDlg.close();
    await reload();
    nowPlaying.refreshTrack(updated);
    bus.emit('library:changed', { reason: 'update', trackId: updated.id });
    bus.emit('toast:show', { message: 'Trackgegevens bijgewerkt.', tone: 'success' });
  });

  function renderQueueList(): void {
    const ids = playback.getUpNextIds();
    const manualCount = playback.getManualQueueCount();
    if (ids.length === 0) {
      queueList.innerHTML = '<p style="color:var(--bh-muted);margin:0">De wachtrij is leeg.</p>';
      return;
    }

    queueList.innerHTML = ids
      .map((id, idx) => {
        const tr = tracks.find((t) => t.id === id);
        if (!tr) return '';
        const tag = idx < manualCount ? '<span class="bh-pill" style="border-color:var(--bh-blue)">Handmatig</span>' : '';
        return `
          <div class="track-row" style="grid-template-columns:1fr auto">
            <div style="min-width:0">
              <div class="track-title">${escapeHtml(tr.title)} ${tag}</div>
              <div class="track-sub">${escapeHtml(tr.artist)} · ${formatDuration(tr.duration)}</div>
            </div>
            <div class="track-actions">
              <button type="button" class="bh-btn bh-btn-sm" data-q-up="${idx}" ${idx === 0 ? 'disabled' : ''} aria-label="Omhoog">↑</button>
              <button type="button" class="bh-btn bh-btn-sm" data-q-down="${idx}" ${idx === ids.length - 1 ? 'disabled' : ''} aria-label="Omlaag">↓</button>
              <button type="button" class="bh-btn bh-btn-sm bh-btn-red" data-q-del="${idx}" aria-label="Verwijder uit wachtrij">✕</button>
            </div>
          </div>
        `;
      })
      .join('');

    queueList.querySelectorAll<HTMLElement>('[data-q-up]').forEach((b) =>
      b.addEventListener('click', () => {
        const idx = Number(b.dataset.qUp);
        playback.moveUpNextItem(idx, idx - 1);
        renderQueueList();
      }),
    );
    queueList.querySelectorAll<HTMLElement>('[data-q-down]').forEach((b) =>
      b.addEventListener('click', () => {
        const idx = Number(b.dataset.qDown);
        playback.moveUpNextItem(idx, idx + 1);
        renderQueueList();
      }),
    );
    queueList.querySelectorAll<HTMLElement>('[data-q-del]').forEach((b) =>
      b.addEventListener('click', () => {
        playback.removeFromUpNext(Number(b.dataset.qDel));
        renderQueueList();
      }),
    );
  }

  function openQueueDialog(): void {
    renderQueueList();
    queueDlg.showModal();
  }

  container.querySelector('#queue-clear-manual')?.addEventListener('click', () => {
    playback.clearManualQueue();
    renderQueueList();
    bus.emit('toast:show', { message: 'Handmatige wachtrij gewist.', tone: 'info' });
  });

  container.querySelector('#queue-save-playlist')?.addEventListener('click', async () => {
    const cur = playback.getCurrentTrack();
    const ids = [...(cur ? [cur.id] : []), ...playback.getUpNextIds()];
    if (ids.length === 0) return;
    const name = `Wachtrij ${new Date().toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' })}`;
    await createPlaylist(name, ids);
    await reload();
    queueDlg.close();
    bus.emit('toast:show', { message: `Wachtrij opgeslagen als "${name}".`, tone: 'success' });
  });

  async function reload(): Promise<void> {
    tracks = await getAllTracks();
    playlists = await getAllPlaylists();
    pruneThumbUrls(new Set(tracks.map((t) => t.id)));
    playback.syncTracks(tracks);
    renderSongs();
    renderPlaylists();
  }

  playback.onChange(() => {
    renderSongs();
    if (viewTab === 'playlists' && activePlaylistId) renderPlaylists();
  });

  return {
    reload,
    getTracks: () => tracks,
    openQueueDialog,
  };
}
