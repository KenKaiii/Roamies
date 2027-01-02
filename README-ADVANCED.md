# Roamies Advanced — fork modifications (2026-12-17)

Fork of [KenKaiii/Roamies](https://github.com/KenKaiii/Roamies) commit `ce779ad` (v0.1.64),
modified for Rajput Yash Singh: Hinglish-first, free-tier only, approval-gated.
**Licence: AGPL-3.0** (see LICENSE). Personal use fine; if you distribute/host this fork,
the full source must stay open under AGPL-3.0. Do not lift this code into closed projects.
Nothing here has been pushed or published anywhere.

## What was added (all in `showcase/tauri/sidecar/`, entry point `adv.mjs`)

| Plan | Module(s) | What it does |
|---|---|---|
| P1 Hindi/Hinglish | `adv-i18n.mjs`, `adv-hinglish.mjs`, `adv-tts.mjs` | en/hi/Hinglish reply strings; Hinglish reminder parser ("kal subah 9 baje…", "har shukravar…", Devanagari); free local Piper Hindi TTS slot with Hinglish fallback message; custom wake phrase ("Suno Roamie") validation |
| P2 Free-model router | `adv-router.mjs` | Gemini free / Groq / OpenRouter free / Ollama presets (cost 0), task-based routing, daily token+request budget with hard stop, offline Lite fallback — never silently paid |
| P3 Approval + undo | `adv-approval.mjs`, `adv-undo.mjs`, `adv-redact.mjs` | Risk levels + Hinglish dry-run previews, India banking/password-manager blocklist, secret-stripping audit log (JSONL export), undo journal (snapshot/restore/prune), OTP/password/banking screen detector (block/blur) |
| P4 Semantic memory | `adv-memory.mjs`, `adv-crypto.mjs` | TF-IDF cosine recall across English/Hinglish/Devanagari with synonym map, fact metadata (source/confidence/expiry), expired-fact flagging, AES-256-GCM + scrypt encryption at rest for the memory file |
| P5 Grounding verify | `adv-grounding.mjs` | UI-tree/OCR/vision confidence fusion with agreement bonus/penalty; click ≥0.75, point-and-ask ≥0.45, else refuse |
| P6 Character creator | `adv-character.mjs` | Original character schema + validation, sample original mascot "Chotu Comet", fan-tribute looks flagged IP-risk (`ipSafe:false`) |
| P7 Task board | `adv-taskboard.mjs` | Background job state machine (queued→running→waiting-approval→done/failed), scoped per-agent permissions, progress + steer queue |
| P8 Skill safety | `adv-skillmanifest.mjs` | Permission manifest parse/validate (files/network/commands), install decision (commands/network ask, secret paths block), version pinning + rollback metadata |
| P9 Phone bridge | `adv-phonebridge.mjs` | Telegram/WhatsApp skeleton, **disabled by default, zero network code**, pairing code + expiry, phone message → reminder/task parsing |
| P10 Windows polish | `adv-windows.mjs`, `adv-settingsio.mjs` | Optional 670MB voice-model download plan, low-end Lite budget display data, settings export/import with secret stripping, code-signing steps |
| P11 Quality | `biome.json`, `package.json` scripts | Biome lint/format for adv modules (`npm run lint`), demo (`npm run demo:adv`) |
| Presets | `adv-presets.mjs` | Routine presets (all disabled by default): YouTube upload checklist, job-hunt follow-up, paper-trading journal (paper only), MCA study deadlines |

Wiring note: `adv.mjs` re-exports everything. These complement the existing `safety.mjs`
tool gate (per repo AGENTS.md).

## Advanced settings screens (panel UI, 2026-12-17)
The panel sidebar has an **Advanced** page with 10 tabs — Language & Voice (English/हिंदी/Hinglish
labels switch live, wake phrase, Piper Hindi TTS + fallback), Free Models (provider order/toggles,
daily token+request budget, hard stop, offline Lite, today's usage bar), Safety (approval level per
risk, dry-run preview, OTP/banking protection, app blocklist editor, audit log + export, undo journal
with restore), Memory+ (search, source/confidence/expiry, forget, encryption toggle — passphrase is
never saved), Pointing (click/point-and-ask confidence sliders + test decision), My Character
(preset incl. Chotu Comet, name, colours, expressions, idle lines, fan-tribute IP-risk note),
Task Board (state chips, scoped permissions, pause/steer), Skills Safety (permission badges, version
pin/rollback, install approval queue), Phone Bridge (Telegram/WhatsApp default off, pairing code),
Presets & Backup (routine preset toggles, voice-model download opt-in, Lite budget, settings
export/import with secrets stripped). Settings persist in the existing config (`config.adv`,
normalized by `adv-settings.mjs`); the panel sends `adv:...` menu actions handled in `sidekick.mjs`.
Screenshots of every tab: `preview-screens/`. API keys are never shown/stored in this UI — they stay
in the OS secret store via the Model page.

## Verified here (Linux VM, Node 24)
- `npm ci` — ok
- `npm test` — **exit 0, all 104 test files pass** (90 original + 14 new adv test files,
  ~1,300+ new assertions/checks)
- `npm run lint` — Biome clean (1 warning, 4 infos, 0 errors)
- `npm run build` — sidecar bundle builds (dist/sidekick.mjs)
- `node adv-demo.mjs` — Hinglish parse, budget hard-stop, approval ask/block,
  semantic recall, undo restore, grounding click/refuse all demonstrated

## Build on your Windows PC (exact steps)
1. Install: Git for Windows, Node.js 24+, Rust (rustup, MSVC toolchain), Tauri v2 prerequisites
   (WebView2 + Visual Studio Build Tools C++).
2. Unzip `roamies-advanced.zip`, open **Git Bash** in the folder.
3. `cd showcase/tauri/sidecar && npm ci && npm test` (tests pehle, green hone chahiye)
4. `cd .. && ./build.sh dev` — debug build chala kar dekho.
5. `./build.sh` — release installer bundle banega.
6. Pehli baar SmartScreen warning aayega (unsigned hai): More info → Run anyway.

## Honest limits (jo yahan nahi ho sakta)
- **Windows installer yahan nahi bana** — ye Linux VM hai, Windows/Tauri build tumhare PC par hoga (steps upar).
- **Code signing nahi hua** — certificate paid hota hai (OV/EV ya Azure Trusted Signing);
  self-signed se SmartScreen nahi hatega. Steps `adv-windows.mjs` me hain.
- **Piper Hindi voice** — slot ready hai, lekin Piper binary + Hindi model tumhe PC par
  download karke path dena hoga; tab tak text fallback chalega.
- **Telegram/WhatsApp bridge** — code skeleton hai, disabled hai; asli bot token aur
  network wiring tumhare account se hoga, yahan koi token nahi dala gaya.
- **Free model presets** — model ids placeholders hain; apni free API key (Gemini/Groq)
  settings me dalni hogi, yahan koi key nahi hai.
- Fan-tribute looks abhi bhi upstream ke hain — commercial use se pehle original
  character (P6) se badlo.
