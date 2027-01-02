// Roamies Advanced settings (AGPL-3.0 fork addition, 2026-12-17): the single settings tree behind the
// panel's Advanced page. Pure + testable: normalizeAdv() sanitizes whatever is on disk, applyAdvAction()
// turns a panel action id ("adv:...") into the next settings tree. No secrets ever live here — API keys
// stay in the OS secret store (secrets.mjs), passphrases are never persisted.
import { DEFAULT_BLOCKED_APPS } from './adv-approval.mjs';
import { SAMPLE_MASCOT } from './adv-character.mjs';
import { normalizeLang } from './adv-i18n.mjs';
import { ROUTINE_PRESETS as PRESETS } from './adv-presets.mjs';

export const ADV_PROVIDERS = ['gemini', 'groq', 'openrouter', 'ollama'];
export const APPROVAL_MODES = ['auto', 'ask', 'block'];
export const RISK_KEYS = ['low', 'medium', 'high', 'critical'];

export const DEFAULT_ADV = Object.freeze({
  lang: 'hinglish',
  wakePhrase: 'Suno Roamie',
  piper: { on: false, modelPath: '', fallback: 'text' },
  router: {
    order: [...ADV_PROVIDERS],
    enabled: { gemini: true, groq: true, openrouter: true, ollama: true },
    dailyTokens: 200000,
    dailyRequests: 200,
    hardStop: true,
    offlineLite: true,
  },
  approval: {
    levels: { low: 'auto', medium: 'ask', high: 'ask', critical: 'block' },
    dryRun: true,
    blocklist: [...DEFAULT_BLOCKED_APPS],
    screenProtect: true,
  },
  memory: { encrypt: false },
  grounding: { click: 0.75, ask: 0.45 },
  character: {
    preset: 'chotu-comet',
    name: SAMPLE_MASCOT.name ?? 'Chotu Comet',
    primary: '#FF8A3D',
    accent: '#2EC4B6',
    expressions: ['happy', 'think', 'alert', 'sleepy'],
    idleLines: ['Kuch kaam hai to bolo, main yahin hoon.', 'Aaj ka plan kya hai?'],
  },
  phone: { telegram: false, whatsapp: false, pairingCode: '', pairingAt: 0 },
  presets: Object.fromEntries((PRESETS ?? []).map((p) => [p.id, false])),
  backup: { voiceModelDownload: false },
});

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const str = (v, d, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : d);
const bool = (v, d) => (typeof v === 'boolean' ? v : d);
const num = (v, d, lo, hi) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d);
const list = (v, d, max = 60) =>
  Array.isArray(v)
    ? [...new Set(v.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().slice(0, 80)))].slice(0, max)
    : [...d];

export function normalizeAdv(raw) {
  const r = obj(raw),
    d = DEFAULT_ADV;
  const router = obj(r.router),
    approval = obj(r.approval),
    character = obj(r.character),
    phone = obj(r.phone);
  const order = list(router.order, d.router.order).filter((p) => ADV_PROVIDERS.includes(p));
  for (const p of ADV_PROVIDERS) if (!order.includes(p)) order.push(p);
  const click = num(obj(r.grounding).click, d.grounding.click, 0.5, 0.99);
  return {
    lang: normalizeLang(r.lang ?? d.lang),
    wakePhrase: str(r.wakePhrase, d.wakePhrase, 40),
    piper: {
      on: bool(obj(r.piper).on, d.piper.on),
      modelPath: str(obj(r.piper).modelPath, '', 400),
      fallback: ['text', 'voicestudio', 'gemini'].includes(obj(r.piper).fallback) ? obj(r.piper).fallback : d.piper.fallback,
    },
    router: {
      order,
      enabled: Object.fromEntries(ADV_PROVIDERS.map((p) => [p, bool(obj(router.enabled)[p], true)])),
      dailyTokens: Math.round(num(router.dailyTokens, d.router.dailyTokens, 0, 100000000)),
      dailyRequests: Math.round(num(router.dailyRequests, d.router.dailyRequests, 0, 100000)),
      hardStop: bool(router.hardStop, d.router.hardStop),
      offlineLite: bool(router.offlineLite, d.router.offlineLite),
    },
    approval: {
      levels: Object.fromEntries(
        RISK_KEYS.map((k) => [k, APPROVAL_MODES.includes(obj(approval.levels)[k]) ? obj(approval.levels)[k] : d.approval.levels[k]]),
      ),
      dryRun: bool(approval.dryRun, d.approval.dryRun),
      blocklist: list(approval.blocklist, d.approval.blocklist),
      screenProtect: bool(approval.screenProtect, d.approval.screenProtect),
    },
    memory: { encrypt: bool(obj(r.memory).encrypt, false) },
    grounding: { click, ask: Math.min(click - 0.01, num(obj(r.grounding).ask, d.grounding.ask, 0.05, 0.98)) },
    character: {
      preset: str(character.preset, d.character.preset, 40),
      name: str(character.name, d.character.name, 40),
      primary: /^#[0-9a-f]{6}$/i.test(character.primary ?? '') ? character.primary : d.character.primary,
      accent: /^#[0-9a-f]{6}$/i.test(character.accent ?? '') ? character.accent : d.character.accent,
      expressions: list(character.expressions, d.character.expressions, 12),
      idleLines: list(character.idleLines, d.character.idleLines, 12),
    },
    phone: {
      telegram: bool(phone.telegram, false),
      whatsapp: bool(phone.whatsapp, false),
      pairingCode: str(phone.pairingCode, '', 12),
      pairingAt: num(phone.pairingAt, 0, 0, Number.MAX_SAFE_INTEGER),
    },
    presets: Object.fromEntries(Object.keys(d.presets).map((k) => [k, bool(obj(r.presets)[k], false)])),
    backup: { voiceModelDownload: bool(obj(r.backup).voiceModelDownload, false) },
  };
}

const clone = (v) => JSON.parse(JSON.stringify(v));

// Panel action ids: adv:<area>:<verb>[:<arg>]. Text/number values ride in the id after the last ':'
// (encodeURIComponent from the panel). Returns { settings, note?, changed } — never throws on junk.
export function applyAdvAction(raw, id) {
  const s = normalizeAdv(clone(obj(raw)));
  const done = (note) => ({ settings: normalizeAdv(s), changed: true, note });
  const none = () => ({ settings: s, changed: false });
  if (typeof id !== 'string' || !id.startsWith('adv:')) return none();
  const [, area, verb, ...rest] = id.split(':');
  const arg = decodeURIComponent(rest.join(':') ?? '');
  switch (`${area}:${verb}`) {
    case 'lang:set':
      s.lang = normalizeLang(arg);
      return done();
    case 'wake:set':
      if (arg.trim()) s.wakePhrase = arg.trim();
      return done();
    case 'piper:toggle':
      s.piper.on = !s.piper.on;
      return done();
    case 'piper:path':
      s.piper.modelPath = arg.trim();
      return done();
    case 'piper:fallback':
      s.piper.fallback = arg;
      return done();
    case 'router:toggle':
      if (ADV_PROVIDERS.includes(arg)) s.router.enabled[arg] = !s.router.enabled[arg];
      return done();
    case 'router:up': {
      const i = s.router.order.indexOf(arg);
      if (i > 0) [s.router.order[i - 1], s.router.order[i]] = [s.router.order[i], s.router.order[i - 1]];
      return done();
    }
    case 'router:tokens':
      s.router.dailyTokens = Number(arg);
      return done();
    case 'router:requests':
      s.router.dailyRequests = Number(arg);
      return done();
    case 'router:hardstop':
      s.router.hardStop = !s.router.hardStop;
      return done();
    case 'router:offline':
      s.router.offlineLite = !s.router.offlineLite;
      return done();
    case 'approval:level': {
      const [risk, mode] = arg.split('=');
      if (RISK_KEYS.includes(risk) && APPROVAL_MODES.includes(mode)) s.approval.levels[risk] = mode;
      return done();
    }
    case 'approval:dryrun':
      s.approval.dryRun = !s.approval.dryRun;
      return done();
    case 'approval:protect':
      s.approval.screenProtect = !s.approval.screenProtect;
      return done();
    case 'blocklist:add':
      if (arg.trim()) s.approval.blocklist.push(arg.trim());
      return done();
    case 'blocklist:remove':
      s.approval.blocklist = s.approval.blocklist.filter((x) => x !== arg);
      return done();
    case 'memory:encrypt':
      s.memory.encrypt = !s.memory.encrypt;
      return done(s.memory.encrypt ? 'Encryption on — passphrase har start par manga jayega, save nahi hota.' : 'Encryption off.');
    case 'grounding:click':
      s.grounding.click = Number(arg);
      return done();
    case 'grounding:ask':
      s.grounding.ask = Number(arg);
      return done();
    case 'character:preset':
      s.character.preset = arg;
      if (arg === 'chotu-comet') s.character.name = 'Chotu Comet';
      return done();
    case 'character:name':
      if (arg.trim()) s.character.name = arg.trim();
      return done();
    case 'character:primary':
      s.character.primary = arg;
      return done();
    case 'character:accent':
      s.character.accent = arg;
      return done();
    case 'character:idle':
      s.character.idleLines = arg
        .split('|')
        .map((x) => x.trim())
        .filter(Boolean);
      return done();
    case 'phone:telegram':
      s.phone.telegram = !s.phone.telegram;
      return done();
    case 'phone:whatsapp':
      s.phone.whatsapp = !s.phone.whatsapp;
      return done();
    case 'phone:pair':
      s.phone.pairingCode = String(Math.floor(100000 + Math.random() * 900000));
      s.phone.pairingAt = Date.now();
      return done('Pairing code ban gaya — 10 minute valid hai.');
    case 'preset:toggle':
      if (arg in s.presets) s.presets[arg] = !s.presets[arg];
      return done();
    case 'backup:voicemodel':
      s.backup.voiceModelDownload = !s.backup.voiceModelDownload;
      return done();
    default:
      return none();
  }
}

// What the panel renders: settings + live extras the sidecar fills in (usage, lists). Secrets stripped.
export function advPanelState(raw, extras = {}) {
  const s = normalizeAdv(raw);
  const usage = obj(extras.usage);
  return {
    ...s,
    usageToday: {
      tokens: num(usage.tokens, 0, 0, Number.MAX_SAFE_INTEGER),
      requests: num(usage.requests, 0, 0, Number.MAX_SAFE_INTEGER),
    },
    audit: Array.isArray(extras.audit) ? extras.audit.slice(-30) : [],
    undo: Array.isArray(extras.undo) ? extras.undo.slice(-30) : [],
    tasks: Array.isArray(extras.tasks) ? extras.tasks : [],
    skillSafety: Array.isArray(extras.skillSafety) ? extras.skillSafety : [],
    installQueue: Array.isArray(extras.installQueue) ? extras.installQueue : [],
    presetsMeta: (PRESETS ?? []).map((p) => ({ id: p.id, title: p.title ?? p.name ?? p.id, hint: p.scheduleHint ?? '' })),
    piperStatus: s.piper.on ? (s.piper.modelPath ? 'path-set' : 'needs-model') : 'off',
  };
}
