import './style.css';
import type { AppEventMap } from './core/types';
import { EventBus } from './core/events';
import { requestPersistentStorage } from './core/db';
import { audioEngine } from './core/ffmpeg';
import { clearShareCache, isNativePlatform } from './native/device';
import { initGlobalDialogs, showErrorDialog, showToast } from './ui/dom';
import { initTheme } from './ui/theme';
import { mountShell } from './ui/shell';
import { mountPlayer } from './modules/player';
import { mountRipper } from './modules/ripper';
import { mountEditor } from './modules/editor';

function startApp(): void {
  initTheme();
  initGlobalDialogs();

  const root = document.getElementById('app-root');
  if (!root) throw new Error('App root element ontbreekt');

  const bus = new EventBus<AppEventMap>();

  bus.on('toast:show', ({ message, tone }) => showToast(message, tone));
  bus.on('error:show', ({ error, context }) => showErrorDialog(error, context));

  audioEngine.onStatus((status) => bus.emit('engine:status', status));

  const shell = mountShell(root, bus);

  const player = mountPlayer(shell.playerPanel, { bus });
  mountRipper(shell.ripperPanel, { bus });
  mountEditor(shell.editorPanel, { bus });

  shell.bindMiniDockControls({
    onTogglePlay: () => player.togglePlay(),
    onNext: () => player.next(),
    onOpenNowPlaying: () => player.openNowPlaying(),
  });

  // Automatically switch to Editor tab whenever another module sends audio to Editor
  bus.on('editor:load', () => {
    shell.setRoute('editor');
  });

  void requestPersistentStorage();
  void clearShareCache();

  // Register clean PWA Service Worker only on web (not inside Capacitor WebView)
  if (!isNativePlatform() && 'serviceWorker' in navigator && import.meta.env.PROD) {
    window.addEventListener('load', () => {
      void navigator.serviceWorker.register('./sw.js').catch(() => undefined);
    });
  }
}

startApp();
