 # Uitleg — Eddiecool Audio Studio (`merged-app`)

> **Coach (Fase B)** · Leestijd: ± 2,5 minuut · Sluit aan op je leerlijn in `team-memory.md`.

---

## 1. Hoe de app werkt (van opstarten tot geluid)

De drie losse bron-apps zijn samengebracht in één modulaire web- en Android-ready app in `merged-app/`, terwijl de drie originele mappen onaangeraakt blijven.

1. **Opstarten & Bauhaus-navigatie (`src/main.ts`, `src/ui/shell.ts`, `src/style.css`):**
   - `startApp()` in `src/main.ts` zet eerst het licht/donker-thema klaar (`initTheme()`), maakt één centrale berichtenbus (`new EventBus()`) en hangt daarna de schil (`mountShell`) met de drie schermen aan elkaar.
   - Elk onderdeel heeft een vaste Bauhaus-vorm en primaire kleur in de navigatie: **Blauwe Driehoek** voor de **Speler**, **Rode Cirkel** voor de **Ripper**, en **Gele Vierkant** voor de **Editor**.
   - Speel je een nummer af en schakel je naar de Ripper of Editor, dan blijft onderin de mini-speler (`#mini-dock` in `src/ui/shell.ts`) gewoon zichtbaar.

2. **De gedeelde kernlaag (`src/core/`):**
   - `src/core/db.ts` beheert één lokale `IndexedDB`-database (`eddiecool-audio-studio`) met drie bakken: `tracks` (tekstgegevens en thumbnails), `audio` (de ruwe audiobestanden) en `playlists`.
   - `src/core/ffmpeg.ts` (`AudioEngine`) laadt `public/ffmpeg/ffmpeg-core.wasm` 100% lokaal voor zowel video-extractie (`ripAudio`) als het knippen/omzetten naar MP3/M4A/OGG/FLAC (`trimAndExport`).
   - `src/core/waveform.ts` berekent de 180 golfvorm-balken (`decodeAudioForEditor`) en schrijft een directe lossless WAV-trim (`encodeAudioBufferToWavBlob`) zonder geheugenproblemen.
   - `src/core/errors.ts` vertaalt technische fouten via `toStudioError()` naar 14 duidelijke Nederlandse meldingen.

3. **De drie losse domeinmodules (`src/modules/`):**
   - **Speler (`src/modules/player/`):** Opgesplitst uit het oude 3.285-regels bestand in `playback.ts` (afspelen, aparte handmatige wachtrij, slaaptimer, visualizer), `library-view.ts` (importeren, zoeken, playlists) en `now-playing.ts` (fullscreen weergave, gesynchroniseerde LRC-lyrics, LRCLIB en LRC-editor).
   - **Ripper (`src/modules/ripper/index.ts`):** Inspecteert video's met `audioEngine.probe()`, gebruikt directe AAC stream-copy waar mogelijk (`canCopyAacToM4a` in `src/core/formats.ts`), en stuurt het resultaat met één klik naar de **Bibliotheek** of direct naar de **Editor**.
   - **Editor (`src/modules/editor/`):** Laadt nummers uit de bibliotheek of van schijf, tekent een sleepbare 180-balken golfvorm (`waveform-canvas.ts`), speelt alleen de gekozen selectie af mét echte pauze/hervat en live fades (`region-player.ts`), en heeft Undo/Redo.

---

## 2. Drie sleutelconcepten uit deze app

- **Module-scheiding (Domain Modules):** De drie mappen onder `src/modules/` importeren elkaar nooit rechtstreeks; het script `scripts/check-boundaries.mjs` controleert automatisch dat elke module alleen praat met `src/core/`, `src/ui/` en `src/native/`.
- **EventBus (`src/core/events.ts`):** Een lichtgewicht prikbord waarop een module een gebeurtenis meldt (zoals `editor:load` of `library:changed`), zodat andere modules daarop reageren zonder dat ze aan elkaar vastgeklonken zitten.
- **Blob & ObjectURL-opruiming (`src/modules/player/playback.ts`):** Een `Blob` is een blok ruwe bestandsdata in de browser, en elke tijdelijke `URL.createObjectURL(blob)` wordt direct weer vrijgegeven met `URL.revokeObjectURL()` zodra je van nummer wisselt om geheugenlekken te voorkomen.

---

## 3. Zelf-doen vervolgoefening (10–15 min)

**Opdracht:** Voeg een extra afspeelsnelheid van **`2×`** toe aan de Speler en controleer of alles blijft kloppen.
1. Open `src/modules/player/playback.ts` en voeg `2` toe aan de toegestane lijst in `loadSettings()` (`[0.75, 1, 1.25, 1.5, 2]`).
2. Open `src/modules/player/now-playing.ts` en voeg `<option value="2">2×</option>` toe in `#np-rate-select`.
3. Draai in `merged-app/` achtereenvolgens `npm run typecheck`, `npm test` en `npm run dev` en test de nieuwe snelheid op een nummer.

---

## 4. Voorstel update voor `team-memory.md`

*(Wordt pas blijvend bijgewerkt na jouw akkoord bij EddieApprove.)*

```markdown
- **Afgeronde leerstappen:**
  - `2026-12-21` — **Eddiecool Audio Studio (`merged-app`):** Drie losse apps (Player, Ripper, Editor) samengevoegd tot één modulaire Vite + TypeScript + Bauhaus app met gedeelde `IndexedDB`, `EventBus`, geautomatiseerde module-grenscontrole (`check-boundaries.mjs`) en getypeerde foutafhandeling (`StudioError`).
```
