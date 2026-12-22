import type { AppEventMap } from '../../core/types';
import type { EventBus } from '../../core/events';
import { PlaybackController } from './playback';
import { createNowPlayingSheet } from './now-playing';
import { mountLibraryView } from './library-view';

export interface PlayerModuleHandle {
  togglePlay: () => void;
  next: () => void;
  openNowPlaying: () => void;
  reloadLibrary: () => Promise<void>;
}

export function mountPlayer(
  container: HTMLElement,
  deps: { bus: EventBus<AppEventMap> },
): PlayerModuleHandle {
  const playback = new PlaybackController(deps.bus);

  let libraryRef: ReturnType<typeof mountLibraryView> | null = null;

  // Mount Now Playing modal on document.body so it stays attached and opens from any tab's Mini-Player dock
  const nowPlaying = createNowPlayingSheet(document.body, playback, deps.bus, () => {
    void libraryRef?.reload();
  });

  libraryRef = mountLibraryView(container, playback, nowPlaying, deps.bus);

  void libraryRef.reload().then(() => playback.restoreLastSession());

  deps.bus.on('library:changed', ({ reason }) => {
    if (reason === 'rip' || reason === 'edit') {
      void libraryRef?.reload();
    }
  });

  deps.bus.on('player:play-track', ({ trackId }) => {
    void libraryRef?.reload().then(() => {
      const ids = libraryRef?.getTracks().map((t) => t.id) ?? [trackId];
      void playback.playFromList(ids, trackId);
    });
  });

  // Desktop keyboard shortcuts (active when not typing in an input or modal)
  window.addEventListener('keydown', (e) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
    if (document.querySelector('dialog[open]')) return;
    if (container.hidden) return;

    if (e.code === 'Space') {
      e.preventDefault();
      void playback.togglePlay();
    } else if (e.key === 'ArrowRight') {
      playback.seekBy(5);
    } else if (e.key === 'ArrowLeft') {
      playback.seekBy(-5);
    } else if (e.key === 'n' || e.key === 'N') {
      void playback.next(false);
    } else if (e.key === 'p' || e.key === 'P') {
      void playback.prev();
    }
  });

  return {
    togglePlay: () => void playback.togglePlay(),
    next: () => void playback.next(false),
    openNowPlaying: () => nowPlaying.open(),
    reloadLibrary: () => libraryRef!.reload(),
  };
}
