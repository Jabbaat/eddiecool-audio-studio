# Ontwerp — Eddiecool Audio Studio (`merged-app`)

> **Ideator (Fase B)** · Op basis van Eddie's keuze bij EddieScope: **Optie 1** (Vite + TypeScript + Tailwind CSS v4 + FFmpeg.wasm + Capacitor 9) met een **Bauhaus & Geometrisch** ontwerp.

---

## 1. Doel & Scope (v1)

**Eddiecool Audio Studio** combineert de drie losse bron-apps tot één modulaire web- en Android-ready applicatie, terwijl de originele mappen (`Eddiecool Audio Player`, `Eddiecool Audioripper`, `Eddiecool-Audio-Editor`) 100% onaangeraakt blijven:

1. **Speler (`src/modules/player/`)** — Offline muziekbibliotheek in IndexedDB, multi-file import + drag-and-drop, metadata + WebP thumbnails, playlists (met 2×2 mozaïek), *Up Next*-wachtrij (met herordenen en opslaan als playlist), mini-player + fullscreen *Now Playing*, gesynchroniseerde LRC-lyrics + LRCLIB auto-fetch + LRC-editor met *Stamp time*, slaaptimer met vloeiende volume-fade, afspeelsnelheid (`0.75×`–`1.5×`), shuffle/repeat, Web Audio visualizer, Media Session API, Screen Wake Lock en directe knop **"Open in Editor"**.
2. **Ripper (`src/modules/ripper/`)** — Video-naar-audio extractie (`mp4`, `m4v`, `mov`, `mkv`, `webm`, `3gp`), `<video>`-preview met MKV-fallback, automatische `ffprobe`-analyse, 5 uitvoerformaten (`MP3`, `M4A` met automatische AAC stream-copy, `OGG`, `WAV`, `FLAC`), 3 kwaliteitspresets (`128`/`192`/`320 kbps`), live grootteschatting, geanimeerde Bauhaus voortgang + annuleren, resultaat-preview, opslaan/delen op toestel én directe knoppen **"Opslaan in Bibliotheek"** en **"Open in Editor"**.
3. **Editor (`src/modules/editor/`)** — Audio openen vanuit de gedeelde **Bibliotheek** of vanaf schijf (`mp3`, `wav`, `m4a`, `ogg`, `flac`), interactief **180-balken waveform-canvas** (klikken om te spoelen + sleepbare Start/Eind-handles én precieze sliders), regio-preview (play/pause met echt hervatten op huidige positie, stop naar startpunt, loop), Fade-in en Fade-out (`0–5 s`), Undo/Redo-geschiedenis, foutloze trim- en fade-export naar `WAV`, `MP3`, `M4A`, `OGG` of `FLAC` via de gedeelde FFmpeg-engine, opslaan op toestel/delen én **"Opslaan in Bibliotheek"**.

---

## 2. Visueel Ontwerp — Bauhaus & Geometrisch

Het ontwerp gebruikt het Bauhaus-principe *vorm volgt functie* met de drie primaire kleuren en drie geometrische basisvormen als vaste visuele ankers voor de drie modules:

| Module | Basisvorm | Primaire kleur | Betekenis |
|---|---|---|---|
| **Speler** | **Driehoek** (`▶`) | **Bauhaus Blauw** (`#1D4ED8`) | Richting, voortgang en afspelen |
| **Ripper** | **Cirkel** (`●`) | **Bauhaus Rood** (`#D62828`) | Opname, spoel en audio-extractie |
| **Editor** | **Vierkant** (`■`) | **Bauhaus Geel** (`#F2B705`) | Kader, knipblok en selectie |

- **Vlakken & lijnen:** Warm atelier-papier (`#F6F3EA`) met diep inktzwart (`#111111`) in licht thema, en Bauhaus Nacht (`#111214` / `#1A1C20`) met krijtwit (`#F6F3EA`) in donker thema. Strakke `2px`–`3px` zwarte/krijtwitte kaders, harde geometrische offset-schaduwen (`4px 4px 0`), hoekige kaarten (`0px` radius) gecombineerd met zuivere cirkels, driehoeken en vierkanten.
- **Typografie:** Lokale `@fontsource-variable/space-grotesk` (geometrische schreefloze koppen/UI) en `@fontsource/space-mono` (tijdscodes, bitrates, bestandsgroottes) — 100% offline.
- **Thema-architectuur (Modern Web Guidance):** `<meta name="color-scheme" content="light dark">` + CSS `light-dark()` tokens + FOUC-preventie inline script in `<head>` + two-state themaknop die terugschakelt naar de systeemvoorkeur.
- **Navigatie:** Responsief geometrisch navigatiemenu — vaste onderbalk op mobiel (`< 900px`) en architecturale linkerbalk op desktop (`>= 900px`), met actieve kleurvlakken per module.

---

## 3. Bestandsstructuur & Strikte Module-scheiding

```text
merged-app/
├── design.md                      # Dit technisch ontwerp (Ideator)
├── uitleg.md                      # Heldere Nederlandse uitleg & oefening (Coach)
├── package.json                   # Vite 8, TypeScript, Tailwind v4, FFmpeg.wasm, Capacitor 9, Vitest
├── capacitor.config.ts            # Capacitor 9 configuratie (nl.eddiecool.audiostudio)
├── tsconfig.json                  # Strict TypeScript configuratie
├── vite.config.ts                 # Vite + Tailwind v4 + FFmpeg worker-configuratie
├── vitest.config.ts               # Unit- & module-grenstests
├── index.html                     # Semantische HTML shell, FOUC-script, modal/toast containers
├── scripts/
│   ├── copy-ffmpeg.mjs            # Kopieert @ffmpeg/core ESM-bestanden lokaal naar public/ffmpeg/
│   └── check-boundaries.mjs       # Geautomatiseerde controle op strikte module-scheiding
├── public/
│   ├── icon.svg                   # Geometrisch Bauhaus app-icoon
│   ├── manifest.json              # PWA manifest
│   ├── sw.js                      # Schone offline Service Worker (zonder dode CDN-links)
│   ├── vendor/jsmediatags.min.js  # Lokale ID3/MP4/FLAC tag-lezer (gekopieerd, bron blijft intact)
│   └── ffmpeg/                    # Gegenereerd door postinstall (ffmpeg-core.js + .wasm)
├── src/
│   ├── main.ts                    # Bootstrap: CSS, thema, gedeelde core, shell en 3 modules
│   ├── style.css                  # Tailwind v4 + Bauhaus design-tokens (`light-dark()`) + componenten
│   ├── core/                      # Gedeelde logica — GEEN DOM- of module-imports!
│   │   ├── types.ts               # Gedeelde TypeScript-interfaces & event-contracten
│   │   ├── events.ts              # Getypeerde EventBus voor veilige communicatie tussen modules
│   │   ├── format.ts              # Tijd-, grootte-, extensie- en bestandsnaam-helpers
│   │   ├── errors.ts              # StudioError + 14 getypeerde Nederlandse foutcodes
│   │   ├── db.ts                  # Gedeelde IndexedDB (tracks, audio, playlists) + quota-beheer
│   │   ├── metadata.ts            # Binaire parsers (WAV/FLAC/OGG/ID3 SYLT/USLT) + probe + WebP thumbs
│   │   ├── lyrics.ts              # LRC-parser, binaire zoekfunctie, tekst-encoding detectie
│   │   ├── lrclib.ts              # LRCLIB API-client met 3-staps zoekstrategie & kandidaat-scoring
│   │   ├── formats.ts             # 5 formaten, 3 bitrates, AAC stream-copy, rip- & trim-argumenten
│   │   ├── ffmpeg.ts              # AudioEngine singleton (WORKERFS, probe, rip, trim+fade, cancel)
│   │   └── waveform.ts            # 180-bar piek-extractie (Web Audio) + pure PCM→WAV encoder
│   ├── native/
│   │   └── device.ts              # Capacitor 9 (Filesystem 3MB chunks, Share, Haptics, SystemBars) + web-fallback
│   ├── ui/
│   │   ├── dom.ts                 # Veilige DOM-helpers, light-dismiss dialogs, popover="manual" toasts
│   │   ├── theme.ts               # Bauhaus licht/donker themabeheer + SystemBars sync
│   │   └── shell.ts               # Geometrische Bauhaus navigatie, header-status & mini-player dock
│   └── modules/                   # 3 strikt gescheiden domeinmodules (importeren elkaar NOOIT!)
│       ├── player/
│       │   ├── index.ts           # Module-entry: mountPlayer(container, deps)
│       │   ├── playback.ts        # Audio-engine, wachtrij, sleep-timer, visualizer, MediaSession, WakeLock
│       │   ├── library-view.ts    # Bibliotheek, import/drop, playlists, zoekbalk, queue-dialog
│       │   └── now-playing.ts     # Fullscreen Now Playing, synced lyrics, LRCLIB & LRC-editor
│       ├── ripper/
│       │   └── index.ts           # Module-entry: mountRipper(container, deps)
│       └── editor/
│           ├── index.ts           # Module-entry: mountEditor(container, deps)
│           ├── waveform-canvas.ts # Interactief 180-bar Bauhaus waveform-canvas (drag handles + seek)
│           └── region-player.ts   # Regio-preview met pauzeren/hervatten, loop en live Web Audio fades
└── tests/
    ├── core.test.ts               # Unit tests voor format, formats, lyrics, errors, waveform, events
    └── boundaries.test.ts         # Bewijst programmatisch dat core/ en de 3 modules elkaar niet schenden
```

### Harde scheidingsregels (getoetst door Checker)
1. **`src/core/*`** mag **nooit** importeren uit `src/modules/*`, `src/ui/*` of `src/native/*`.
2. **`src/modules/player/*`** mag **nooit** importeren uit `src/modules/ripper/*` of `src/modules/editor/*`.
3. **`src/modules/ripper/*`** mag **nooit** importeren uit `src/modules/player/*` of `src/modules/editor/*`.
4. **`src/modules/editor/*`** mag **nooit** importeren uit `src/modules/player/*` of `src/modules/ripper/*`.
5. Alle cross-module acties (zoals *"Ripper → Opslaan in Bibliotheek"* of *"Speler → Open in Editor"*) lopen uitsluitend via **gedeelde `core/db.ts`** en de **getypeerde `EventBus`** in `core/events.ts`.

---

## 4. Datastroom (Rip → Edit → Play)

```text
[Video-bestand] ──► Ripper (FFmpeg.wasm WORKERFS)
                        │
                        ├──► Opslaan op toestel / Delen (native/device.ts)
                        ├──► Opslaan in Bibliotheek ──► core/db.ts ──► event 'library:changed' ──► Speler + Editor
                        └──► Open in Editor ──────────► event 'editor:load-blob' ──► Editor (Waveform + Trim + Fade)
                                                                                        │
                                                                                        ├──► Export (FFmpeg.wasm / WAV)
                                                                                        └──► Opslaan in Bibliotheek ──► Speler
```

- **Geheugenbeheer:** Elke module beheert zijn eigen `URL.createObjectURL()`-levenscyclus en ruimt oude URL's direct op via `URL.revokeObjectURL()` bij wisselen of verwijderen.
- **Bronmappen:** De drie originele bronmappen worden tijdens build en runtime nooit gelezen of gewijzigd.

---

## 5. Architectuurkeuzes ("Waarom") & Opgeloste Bron-bugs

| Keuze | Waarom | Opgeloste bron-bug |
|---|---|---|
| **Single-threaded `@ffmpeg/core`** | Werkt 100% offline zonder COOP/COEP-headers in elke browser én Capacitor WebView. | Voorkomt `SharedArrayBuffer`-fouten op Android. |
| **Gedeelde `FFmpeg.wasm`-export voor Editor** | Echte AAC/MP3/OGG/WAV/FLAC-encoding + `-af afade` filters, plus snelle pure-JS WAV-encoder voor directe trims zonder FFmpeg-wachttijd. | Lost de **M4A raw-mux bug** en het **WAV OOM-geheugenlek** uit `Eddiecool-Audio-Editor` op. |
| **Web Audio `decodeAudioData` + `Float32Array` pieken** | Nauwkeurige sample-uitlezing zonder endianness-fouten en zonder afgeknipt einde. | Lost de **`ByteOrder.LITTLE_ENDIAN`**- en **EOS-drain bug** uit `AudioDecoder.kt` op. |
| **RegionPlayer met echte pause/resume** | Houdt huidige afspeelpositie vast binnen `[trimStart, trimEnd]`, met live `GainNode` fade-preview. | Lost de Kotlin-bug op waarbij `play()` altijd naar `trimStart` terugsprong. |
| **Veilige trim-clamping** | Dynamische minimumlengte `Math.min(0.5, duration)` i.p.v. harde `500 ms`. | Voorkomt crash bij audiofragmenten korter dan 500 ms. |
| **Opgesplitste Player (`playback`, `library-view`, `now-playing`)** | Vervangt het 3.285-regels monolithische `app.js` door 4 overzichtelijke bestanden met aparte gebruikerswachtrij (`manualQueue`) en contextwachtrij. | Lost de **`openTrackMenu` cover-bug**, de **`replaceTrack` playlist-refresh bug** en het **overschrijven van de wachtrij** op. |
| **Build-time Tailwind v4 + lokale fonts** | Geen 282 KB runtime CSS-compiler in de browser en geen externe font-verzoeken. | Snellere koude start en echte offline PWA (ook schone `sw.js`). |

---

## 6. Foutafhandeling & Randgevallen

- **Getypeerde fouten (`StudioError`):** 14 foutcodes (`NOT_A_VIDEO`, `NOT_AN_AUDIO`, `TOO_BIG`, `OUTPUT_TOO_BIG`, `NO_AUDIO`, `INVALID_MEDIA`, `ENGINE_LOAD`, `OUT_OF_MEMORY`, `CONVERT_FAILED`, `CANCELLED`, `QUOTA_EXCEEDED`, `SAVE_FAILED`, `SHARE_FAILED`, `UNKNOWN`), elk vertaald naar een heldere Nederlandse melding in een modal `<dialog closedby="any">` met inklapbare technische details.
- **Randgevallen:**
  - Lege bestanden (`0 bytes`) of verkeerde bestandstypen worden vóór verwerking geweigerd.
  - Opslagruimte wordt vooraf gecontroleerd (`assertSpaceFor` met 10% marge) met waarschuwing bij >90% gebruik.
  - Video zonder audiospoor wordt via `ffprobe` gedetecteerd voordat de gebruiker op Rip klikt.
  - Korte audiofragmenten (`< 500 ms`) worden veilig geclampt in de Editor.
  - Offline / LRCLIB niet bereikbaar: vriendelijke melding zonder de speler te blokkeren.
  - Web Audio visualizer faalt of wordt geblokkeerd: valt stil terug op geometrische "breathing" Bauhaus-balken zonder afspelen te verstoren.
  - Modal dialogs gebruiken `closedby="any"` met een JavaScript-backdrop fallback voor oudere browsers; toasts gebruiken `popover="manual"` met een `aria-live`-regio en sluitknop.

---

## 7. Security & Privacy

- **Geen API-keys of secrets:** Alle audioverwerking draait 100% lokaal op het apparaat. De enige optionele netwerkcall is het publieke, sleutelloze `https://lrclib.net/api` voor songteksten (met 12s timeout).
- **XSS-preventie:** Alle externe/gebruikersdata (bestandsnamen, ID3-tags, songteksten, playlist-namen) worden uitsluitend via `textContent` of strikte `escapeHtml()` gerenderd — nooit ongeschoond via `innerHTML`.
- **Veilige bestandsnamen:** `sanitizeBaseName()` stript pad-tekens (`/`, `\`, `..`), ongeldige Android/Windows-tekens en beperkt lengte tot 100 tekens.
- **Android-opslag:** Scoped Storage (`Documents/AudioStudio/`) en `FileProvider`-cache voor delen, zonder onnodige brede permissies.

---

## 8. Testcriteria (voor Checker 8/8)

1. **Typecheck & Build:** `npm run typecheck` (`tsc --noEmit`) en `npm run build` (`vite build`) slagen met 0 fouten en 0 ontbrekende lokale assets (incl. `public/ffmpeg/ffmpeg-core.wasm` en `public/vendor/jsmediatags.min.js`).
2. **Geautomatiseerde tests (`npm test`):**
   - Unit tests op alle pure kernmodules (`format`, `formats`, `lyrics`, `errors`, `waveform` WAV-encoding, `events`).
   - Programmatische **module-scheidingstest** (`boundaries.test.ts` + `scripts/check-boundaries.mjs`) bewijst dat er nul verboden cross-module imports bestaan.
3. **Live Browser-verificatie (desktop én mobiel viewport):**
   - App start zonder console- of runtimefouten.
   - Bauhaus-navigatie schakelt feilloos tussen **Driehoek (Speler)**, **Cirkel (Ripper)** en **Vierkant (Editor)**; licht/donker thema schakelt direct.
   - Echte end-to-end flow getest met een echt gegenereerd test-audiobestand: importeren in Speler → afspelen & playlist maken → openen in Editor → waveform wordt getekend, trim-grenzen aanpassen, exporteren en opslaan in Bibliotheek → Ripper valideert invoer en toont correcte foutafhandeling bij een ongeldig bestand.
   - Mobiele weergave (`390×844`) én desktop weergave (`1280×800`) hebben geen horizontale overflow of overlappende elementen.
4. **Bronintegriteit:** De 3 originele bronmappen zijn aantoonbaar ongewijzigd.
5. **Uitleg & leerlijn (`uitleg.md`):** Voldoet aan alle 4 Coach-criteria (C1–C4).
