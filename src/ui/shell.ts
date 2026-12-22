import type { AppEventMap, AppRoute, EngineStatus, TrackRecord } from '../core/types';
import type { EventBus } from '../core/events';
import { formatBytes, formatDuration } from '../core/format';
import { getStorageEstimate } from '../core/db';
import { toggleTheme } from './theme';
import { escapeHtml } from './dom';

export interface ShellRefs {
  playerPanel: HTMLElement;
  ripperPanel: HTMLElement;
  editorPanel: HTMLElement;
  setRoute: (route: AppRoute) => void;
  refreshStorageBadge: () => Promise<void>;
  bindMiniDockControls: (handlers: {
    onTogglePlay: () => void;
    onNext: () => void;
    onOpenNowPlaying: () => void;
  }) => void;
}

export function mountShell(root: HTMLElement, bus: EventBus<AppEventMap>): ShellRefs {
  root.innerHTML = `
    <header class="studio-topbar">
      <div class="studio-brand">
        <div class="brand-mark" aria-hidden="true">
          <span class="bh-shape-circle" style="width:12px;height:12px"></span>
          <span class="bh-shape-triangle" style="border-top-width:6px;border-bottom-width:6px;border-left-width:11px"></span>
          <span class="bh-shape-square" style="width:12px;height:12px"></span>
        </div>
        <div>
          <h1 class="brand-title">Eddiecool Audio Studio</h1>
          <span class="brand-sub">Bauhaus Editie · Speler · Ripper · Editor</span>
        </div>
      </div>

      <div class="topbar-meta">
        <div class="bh-pill" id="engine-pill" title="Lokale FFmpeg.wasm status">
          <span class="bh-led" id="engine-led" data-state="idle" aria-hidden="true"></span>
          <span id="engine-label">Engine standby</span>
        </div>
        <div class="bh-pill" id="storage-pill" title="Lokale IndexedDB opslag">
          <span id="storage-label">Opslag: —</span>
        </div>
        <button type="button" class="bh-btn bh-btn-sm theme-toggle-btn" id="theme-toggle-btn" aria-label="Wissel licht of donker thema">
          <span class="icon-moon" aria-hidden="true">☾ Donker</span>
          <span class="icon-sun" aria-hidden="true">☀ Licht</span>
        </button>
      </div>
    </header>

    <div class="studio-body">
      <nav class="studio-nav" aria-label="Hoofdnavigatie">
        <button type="button" class="nav-geo-btn" data-route="player" aria-current="page">
          <span class="geo-glyph bh-shape-triangle" aria-hidden="true"></span>
          <span class="nav-text">
            <span>Speler</span>
            <span class="nav-sub">Bibliotheek &amp; Lyrics</span>
          </span>
        </button>

        <button type="button" class="nav-geo-btn" data-route="ripper">
          <span class="geo-glyph bh-shape-circle" aria-hidden="true"></span>
          <span class="nav-text">
            <span>Ripper</span>
            <span class="nav-sub">Video naar Audio</span>
          </span>
        </button>

        <button type="button" class="nav-geo-btn" data-route="editor">
          <span class="geo-glyph bh-shape-square" aria-hidden="true"></span>
          <span class="nav-text">
            <span>Editor</span>
            <span class="nav-sub">Waveform &amp; Trim</span>
          </span>
        </button>

        <div class="nav-legend">
          <strong>BAUHAUS STUDIO</strong><br />
          ▶ Blauw = Speler<br />
          ● Rood = Ripper<br />
          ■ Geel = Editor<br /><br />
          100% lokaal · Gedeelde bibliotheek
        </div>
      </nav>

      <main class="studio-main">
        <section id="panel-player" class="module-panel" aria-label="Speler"></section>
        <section id="panel-ripper" class="module-panel" aria-label="Ripper" hidden></section>
        <section id="panel-editor" class="module-panel" aria-label="Editor" hidden></section>
      </main>
    </div>

    <aside id="mini-dock" class="mini-dock" hidden aria-label="Mini-speler">
      <div class="mini-dock-progress" id="mini-dock-progress"></div>
      <div class="bh-shape-triangle" aria-hidden="true"></div>
      <div class="track-meta" id="mini-dock-open" style="flex:1">
        <div class="track-title" id="mini-dock-title">—</div>
        <div class="track-sub" id="mini-dock-sub">—</div>
      </div>
      <button type="button" class="bh-btn bh-btn-blue bh-btn-sm" id="mini-dock-play" aria-label="Afspelen of pauzeren">▶</button>
      <button type="button" class="bh-btn bh-btn-sm" id="mini-dock-next" aria-label="Volgende nummer">⏭</button>
    </aside>
  `;

  const playerPanel = root.querySelector('#panel-player') as HTMLElement;
  const ripperPanel = root.querySelector('#panel-ripper') as HTMLElement;
  const editorPanel = root.querySelector('#panel-editor') as HTMLElement;
  const navBtns = Array.from(root.querySelectorAll<HTMLButtonElement>('.nav-geo-btn'));
  const engineLed = root.querySelector('#engine-led') as HTMLElement;
  const engineLabel = root.querySelector('#engine-label') as HTMLElement;
  const storageLabel = root.querySelector('#storage-label') as HTMLElement;
  const themeBtn = root.querySelector('#theme-toggle-btn') as HTMLButtonElement;

  const miniDock = root.querySelector('#mini-dock') as HTMLElement;
  const miniProgress = root.querySelector('#mini-dock-progress') as HTMLElement;
  const miniTitle = root.querySelector('#mini-dock-title') as HTMLElement;
  const miniSub = root.querySelector('#mini-dock-sub') as HTMLElement;
  const miniPlayBtn = root.querySelector('#mini-dock-play') as HTMLButtonElement;
  const miniNextBtn = root.querySelector('#mini-dock-next') as HTMLButtonElement;
  const miniOpenZone = root.querySelector('#mini-dock-open') as HTMLElement;

  let activeRoute: AppRoute = 'player';
  let currentTrack: TrackRecord | null = null;

  const setRoute = (route: AppRoute) => {
    activeRoute = route;
    playerPanel.hidden = route !== 'player';
    ripperPanel.hidden = route !== 'ripper';
    editorPanel.hidden = route !== 'editor';

    for (const btn of navBtns) {
      if (btn.dataset.route === route) {
        btn.setAttribute('aria-current', 'page');
      } else {
        btn.removeAttribute('aria-current');
      }
    }

    miniDock.hidden = !currentTrack;
    bus.emit('route:change', { route });
  };

  for (const btn of navBtns) {
    btn.addEventListener('click', () => {
      const target = btn.dataset.route as AppRoute | undefined;
      if (target && target !== activeRoute) setRoute(target);
    });
  }

  themeBtn.addEventListener('click', () => {
    const next = toggleTheme();
    bus.emit('toast:show', {
      message: next === 'dark' ? 'Bauhaus Nacht-thema actief.' : 'Bauhaus Atelier-thema actief.',
      tone: 'info',
    });
  });

  const updateEngineStatus = (status: EngineStatus) => {
    engineLed.dataset.state = status.state;
    if (status.state === 'idle') engineLabel.textContent = 'Engine standby';
    else if (status.state === 'loading') engineLabel.textContent = `FFmpeg laden ${status.percent}%`;
    else if (status.state === 'ready') engineLabel.textContent = 'FFmpeg gereed';
    else if (status.state === 'busy') engineLabel.textContent = `${status.label} ${status.percent}%`;
    else engineLabel.textContent = 'Engine fout';
  };

  bus.on('engine:status', updateEngineStatus);

  bus.on('player:state', ({ track, playing, currentTime, duration }) => {
    currentTrack = track;
    if (!track) {
      miniDock.hidden = true;
      return;
    }
    miniDock.hidden = false;
    miniTitle.textContent = track.title;
    miniSub.innerHTML = `${escapeHtml(track.artist)} · <span class="font-mono-tech">${formatDuration(currentTime)} / ${formatDuration(duration || track.duration)}</span>`;
    miniPlayBtn.textContent = playing ? '⏸' : '▶';
    const pct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
    miniProgress.style.setProperty('--progress', `${pct.toFixed(1)}%`);
  });

  const refreshStorageBadge = async () => {
    const est = await getStorageEstimate();
    if (est.quota > 0) {
      const pct = Math.round(est.ratio * 100);
      storageLabel.textContent = `Opslag: ${formatBytes(est.usage)} (${pct}%)`;
    } else {
      storageLabel.textContent = `Opslag: ${formatBytes(est.usage)}`;
    }
  };

  void refreshStorageBadge();
  bus.on('library:changed', () => {
    void refreshStorageBadge();
  });

  return {
    playerPanel,
    ripperPanel,
    editorPanel,
    setRoute,
    refreshStorageBadge,
    bindMiniDockControls: ({ onTogglePlay, onNext, onOpenNowPlaying }) => {
      miniPlayBtn.addEventListener('click', onTogglePlay);
      miniNextBtn.addEventListener('click', onNext);
      miniOpenZone.addEventListener('click', onOpenNowPlaying);
    },
  };
}
