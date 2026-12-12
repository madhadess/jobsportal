# Asset sources and licenses

Every asset in the game was produced from scratch for this project. No paid packs, user-supplied models or third-party character/arena assets are used. The tables below show how each category is generated and which external open-licensed components it depends on.

## Content produced by this project

| Category | Location | How it is generated | License |
|---|---|---|---|
| 12 characters (mesh, rig, animations, texture) | `assets/characters/` | `tools/asset-generation/blender/*.py` (Blender 4 Python, procedural modelling + rig + keyframe animation) | Project's own |
| Arenas, parkour lab | `assets/arenas/`, `packages/game-engine/src/render/arenas*` | Procedural geometry (Three.js code) + generated textures | Project's own |
| Textures, VFX | `assets/textures/`, `assets/vfx/` | Procedural / shader code | Project's own |
| Sound effects (106 sounds, incl. ambience) | `assets/audio/sfx`, `assets/audio/ui`, `assets/audio/ambience` | `tools/asset-generation/audio/gen_sfx.py` (numpy synthesis: oscillators, noise, filters, envelopes) | Project's own |
| Music | `assets/music/` | `tools/asset-generation/audio/gen_music.py` (procedural composition + synthesis) | Project's own |
| Voice lines (12 characters × 14 lines × TR/EN) | `assets/audio/voice/` | `tools/asset-generation/audio/gen_voice.py` (see below) | Generated output; model attribution required (below) |
| Character portraits | `assets/ui/portraits/` | `tools/asset-generation/ui/portraits.py`: renders the project's own 3D characters with the game renderer | Project's own |
| Logo, app icons, UI icons | `assets/ui/icon.svg`, `assets/ui/app/`, `apps/web/src/ui/icons.tsx` | Hand-written SVG geometry, `tools/asset-generation/ui/app_icons.mjs` | Project's own |

## External open-licensed components

### Voice synthesis
- **Piper TTS voice `en_US-libritts_r-medium`**: MIT license (rhasspy/piper-voices). Downloaded with `tools/asset-generation/audio/fetch_models.py` and verified with SHA-256; it is not included in the repository.
- **LibriTTS-R dataset** (the model's training data): **CC BY 4.0**. Koizumi, Y. et al., *LibriTTS-R: A Restored Multi-Speaker Text-to-Speech Corpus*, 2023. Required attribution: the in-game credits and this file.
- Speakers are chosen per character from the 904 voices in the model's multi-speaker set by measured intelligibility. The selection and rationale are in `tools/asset-generation/audio/speaker_assignment.json`. Each output is then given a character-specific effect chain (pitch/formant, EQ, saturation).
- **piper-tts 1.9.1 (GPL-3.0) and espeak-ng data**: used only as offline generation tools on the developer machine. The game neither ships nor links these components; only the WAV/OGG/MP3 files they produce are distributed.
- **Turkish:** the model is English-only. Turkish text is converted to phonemes with espeak-ng `tr` and mapped onto the model's phoneme set. This is a quality limit. In automatic speech recognition (faster-whisper small, language forced) the measured mean CER is **0.30 for Turkish and 0.029 for English**. Only 32 % of Turkish lines and 94 % of English lines fall below 0.2 CER (`tests/reports/voice-intelligibility.json`). For this reason the default voice language is English, Turkish voices are offered as an option, and subtitles are always Turkish.
- **faster-whisper `small`** (MIT): used only to measure intelligibility. It is not part of the game.

### Fonts
- **Exo 2**: SIL Open Font License 1.1, © 2013 The Exo 2 Project Authors. `assets/ui/fonts/LICENSE-Exo2.txt`
- **Chakra Petch**: SIL Open Font License 1.1, © 2018 The Chakra Petch Project Authors. `assets/ui/fonts/LICENSE-ChakraPetch.txt`
- Downloaded with `tools/asset-generation/ui/fetch_fonts.py` (latin + latin-ext subsets); file hashes are in `assets/ui/fonts/fonts-manifest.json`.

### Software libraries
The runtime libraries (three.js MIT, React MIT, Rapier Apache-2.0, Colyseus MIT, Express MIT, mysql2 MIT, ioredis MIT, Electron MIT) are listed with their versions in each package's `package.json`; the license texts are in their packages under `node_modules`.

## Regenerating

```bash
pnpm assets:characters   # Blender 4.x required
pnpm assets:audio        # python3 + numpy/scipy; for voices first run: python3 tools/asset-generation/audio/fetch_models.py
pnpm assets:ui           # fonts, app icons, portraits (Playwright Chromium + ImageMagick)
```
