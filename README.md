# Eddiecool Audio Studio (Bauhaus Editie)

Drie audiogereedschappen gecombineerd in één modulaire web- en Android-app (Vite + TypeScript + Tailwind CSS v4 + FFmpeg.wasm + Capacitor 9). Alles draait 100% lokaal in de browser of op je telefoon — audiobestanden worden nooit geüpload.

- **Live web-app (PWA):** https://eddiecool.nl/audio-studio/
- **Technisch ontwerp:** [design.md](./design.md)
- **Uitleg & leerlijn:** [uitleg.md](./uitleg.md)

## Modules (Bauhaus & Geometrisch)

| Module | Vorm & Kleur | Functies |
|---|---|---|
| **Speler** (`src/modules/player/`) | **▶ Blauwe Driehoek** | Offline muziekbibliotheek (`IndexedDB`), playlists, wachtrij, mini-player + Now Playing, gesynchroniseerde LRC-lyrics + LRCLIB + LRC-editor, visualizer, slaaptimer, snelheid, Media Session |
| **Ripper** (`src/modules/ripper/`) | **● Rode Cirkel** | Video-naar-audio extractie (`MP4`, `MOV`, `MKV`, `WebM`, `3GP`) via lokale `FFmpeg.wasm`, automatische `ffprobe`-analyse, 5 formaten (`MP3`, `M4A` met AAC stream-copy, `OGG`, `WAV`, `FLAC`), direct doorsturen naar Bibliotheek of Editor |
| **Editor** (`src/modules/editor/`) | **■ Gele Vierkant** | Interactieve 180-balken waveform, sleepbare trim-handles, regio-preview met pauzeren/hervatten en loop, Fade-in / Fade-out, Undo/Redo, directe WAV-export of MP3/M4A/OGG/FLAC-export |

## Lokaal starten & testen

```bash
npm install
npm run dev
```

*(Tijdens `npm install` kopieert `scripts/copy-ffmpeg.mjs` automatisch de lokale FFmpeg.wasm-bestanden naar `public/ffmpeg/`.)*

### Controles & build

```bash
npm run typecheck          # TypeScript controle
npm run check:boundaries   # Controleert strikte scheiding tussen core/ en de 3 modules
npm test                   # Vitest unit- & module-grenstests
npm run build              # Productie-build in dist/
```

### Android-build (Capacitor 9)

```bash
npm run android:sync
npm run android:open
```
