import { syncSystemBars } from '../native/device';

const STORAGE_KEY = 'eddiecool-color-scheme';

function getMeta(): HTMLMetaElement | null {
  return document.querySelector('meta[name="color-scheme"]');
}

function getSystemScheme(): 'light' | 'dark' {
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function getEffectiveScheme(): 'light' | 'dark' {
  const content = getMeta()?.content;
  if (content === 'dark' || content === 'light') return content;
  return getSystemScheme();
}

function applyScheme(value: 'light' | 'dark' | 'light dark'): void {
  const meta = getMeta();
  if (meta) meta.content = value;
  const effective = value === 'light dark' ? getSystemScheme() : value;
  void syncSystemBars(effective === 'dark');
}

export function initTheme(): void {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(STORAGE_KEY);
  } catch {
    // ignore storage access restrictions
  }
  if (saved === 'light' || saved === 'dark') {
    applyScheme(saved);
  } else {
    applyScheme('light dark');
  }

  window.addEventListener('storage', (e) => {
    if (e.key !== STORAGE_KEY) return;
    if (e.newValue === 'light' || e.newValue === 'dark') {
      applyScheme(e.newValue);
    } else {
      applyScheme('light dark');
    }
  });
}

export function toggleTheme(): 'light' | 'dark' {
  const currentRendered = getEffectiveScheme();
  const target: 'light' | 'dark' = currentRendered === 'dark' ? 'light' : 'dark';
  const system = getSystemScheme();

  try {
    if (target === system) {
      localStorage.removeItem(STORAGE_KEY);
      applyScheme('light dark');
    } else {
      localStorage.setItem(STORAGE_KEY, target);
      applyScheme(target);
    }
  } catch {
    applyScheme(target);
  }
  return target;
}
