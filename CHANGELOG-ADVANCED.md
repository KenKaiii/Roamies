# Changelog — Roamies Advanced fork

## 2026-12-17 — Advanced modifications (owner: "abhi sab kar do")
Base: KenKaiii/Roamies ce779ad (v0.1.64), AGPL-3.0. Not pushed/published.

Added 19 new sidecar modules (`adv.mjs` entry + 17 `adv-*.mjs` + `adv-demo.mjs`),
14 new test files, `biome.json`, lint/demo npm scripts, `@biomejs/biome` devDependency.
No original source files were modified except `sidecar/package.json` (+lockfile) scripts/devDep.

- P1 Hindi/Hinglish i18n, reminder parser, Piper TTS slot, wake phrase
- P2 Free-model presets + router + daily budget hard stop + Lite fallback
- P3 Approval policy + dry-run previews + blocklist + audit log, undo journal, sensitive-screen redaction
- P4 TF-IDF semantic memory (EN/Hinglish/Devanagari), expiry, AES-256-GCM encryption at rest
- P5 Grounding confidence fusion, click/point-and-ask/refuse thresholds
- P6 Original character schema + "Chotu Comet" mascot, fan-tribute IP-risk flags
- P7 Task board state machine, scoped agent permissions, steer queue
- P8 Skill permission manifests, install decisions, pinning/rollback
- P9 Phone bridge skeleton (disabled, no network), pairing codes
- P10 Optional voice-model plan, Lite budget, settings export/import (secret-stripped), signing steps
- P11 Biome lint/format config; routine presets (YouTube, job hunt, paper trading, MCA study)

Verified: npm ci ok; npm test exit 0 (104 test files); biome lint 0 errors;
sidecar build ok; demo script ok. Windows installer + code signing pending owner PC.

## 2026-12-17 — Advanced settings screens (owner: "Tauri UI me settings screens bhi banao")
- Panel: new Advanced sidebar page, 10 tabs (Language & Voice, Free Models, Safety, Memory+,
  Pointing, My Character, Task Board, Skills Safety, Phone Bridge, Presets & Backup), Hinglish labels
  with live English/हिंदी/Hinglish switching, existing panel design language (group/toggle/picks/tabs).
- Sidecar: `adv-settings.mjs` (settings tree, sanitize, `adv:...` action handler, panel state),
  wired into `sidekick.mjs` config + panelState + onMenu; `test/adv-settings.test.mjs` (57 checks).
- Browser preview sample data for all Advanced tabs; screenshots in `preview-screens/` (11 PNGs).
- Biome formatting fixes so `npm run lint` is 0 errors.
