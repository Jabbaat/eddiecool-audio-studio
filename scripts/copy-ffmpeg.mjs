import { copyFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = resolve(root, 'node_modules/@ffmpeg/core/dist/esm');
const destDir = resolve(root, 'public/ffmpeg');

const files = ['ffmpeg-core.js', 'ffmpeg-core.wasm'];

if (!existsSync(srcDir)) {
  console.warn('[copy-ffmpeg] @ffmpeg/core niet gevonden in node_modules; overgeslagen.');
  process.exit(0);
}

mkdirSync(destDir, { recursive: true });

for (const name of files) {
  const from = resolve(srcDir, name);
  const to = resolve(destDir, name);
  copyFileSync(from, to);
  console.log(`[copy-ffmpeg] Gekopieerd: ${name} -> public/ffmpeg/${name}`);
}
