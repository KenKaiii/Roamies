// P9 PhoneBridge (Roamies Advanced fork) — AGPL-3.0-only.
// Lets a paired phone (Telegram/WhatsApp) send reminders/tasks to the desktop agent.
// SAFETY: disabled by default, and this module makes NO network calls at all. It only
// validates config, pairing codes, parses inbound text, and formats outbound text.
// The actual channel transport (bot polling/webhook) is a separate, opt-in wiring step
// that must check phoneBridgeDecision()/assertPhoneBridgeEnabled() before doing anything.
// No real tokens live here: a bot token, if the user ever adds one, belongs in the OS
// secret store (see secrets.mjs), never in this config object or in exported settings.
//
// TODO(adv-hinglish): adv-hinglish.mjs is being created in parallel with
// parseHinglishReminder(text, now). Once it lands, delegate the Hinglish branch of
// parsePhoneMessage() to it and keep parseHinglishReminderFallback() only as a fallback
// if that import is unavailable. Do not import it yet (avoids a race with the other worker).
import { randomInt, timingSafeEqual } from 'node:crypto';

export const PHONE_BRIDGE_CHANNELS = Object.freeze(['telegram', 'whatsapp']);
export const PAIRING_CODE_LENGTH = 6;
export const PAIRING_TTL_MS = 10 * 60 * 1000; // 10 minutes

/** Disabled by default: nothing pairs, nothing sends, until the user turns it on. */
export const DEFAULT_PHONE_BRIDGE_CONFIG = Object.freeze({
  enabled: false,
  channel: 'telegram',
  pairingCode: null,
  pairingExpiresAt: null,
  pairedAt: null,
});

export function defaultPhoneBridgeConfig() {
  return { ...DEFAULT_PHONE_BRIDGE_CONFIG };
}

/**
 * Validate/normalise a (possibly partial, possibly persisted) config.
 * Unknown keys are dropped (so a stray token field can never ride along),
 * an unknown channel is an error rather than a silent fallback.
 */
export function normalizePhoneBridgeConfig(config = {}) {
  if (config == null || typeof config !== 'object' || Array.isArray(config)) {
    throw new TypeError('PhoneBridge config must be an object.');
  }
  const channel = config.channel ?? DEFAULT_PHONE_BRIDGE_CONFIG.channel;
  if (!PHONE_BRIDGE_CHANNELS.includes(channel)) {
    throw new TypeError(`PhoneBridge channel must be one of ${PHONE_BRIDGE_CHANNELS.join(', ')}; got "${channel}".`);
  }
  const pairingCode = config.pairingCode == null ? null : String(config.pairingCode).trim() || null;
  const pairingExpiresAt = Number.isFinite(config.pairingExpiresAt) ? config.pairingExpiresAt : null;
  const pairedAt = Number.isFinite(config.pairedAt) ? config.pairedAt : null;
  return {
    enabled: config.enabled === true, // only an explicit true enables it
    channel,
    pairingCode,
    pairingExpiresAt,
    pairedAt,
  };
}

/** Decision object for callers that prefer not to throw. Never touches the network. */
export function phoneBridgeDecision(config = {}) {
  let cfg;
  try {
    cfg = normalizePhoneBridgeConfig(config);
  } catch (e) {
    return { allowed: false, enabled: false, reason: 'invalid-config', message: e.message };
  }
  if (!cfg.enabled) {
    return {
      allowed: false,
      enabled: false,
      reason: 'disabled',
      channel: cfg.channel,
      message: 'PhoneBridge band hai. Pehle settings me ise on karo, phir phone pair karo.',
    };
  }
  return { allowed: true, enabled: true, reason: 'enabled', channel: cfg.channel, message: 'PhoneBridge on hai.' };
}

/** Throwing guard for transport code paths. Disabled => PHONE_BRIDGE_DISABLED. */
export function assertPhoneBridgeEnabled(config = {}) {
  const d = phoneBridgeDecision(config);
  if (!d.allowed) {
    const err = new Error(d.message);
    err.code = d.reason === 'disabled' ? 'PHONE_BRIDGE_DISABLED' : 'PHONE_BRIDGE_INVALID_CONFIG';
    err.decision = d;
    throw err;
  }
  return normalizePhoneBridgeConfig(config);
}

/**
 * A fresh 6-digit pairing code. `random` is injectable for tests; the default is
 * crypto-random. Returns the code plus its expiry so the caller can persist both.
 */
export function generatePairingCode({ now = Date.now(), ttlMs = PAIRING_TTL_MS, random } = {}) {
  if (!Number.isFinite(now)) throw new TypeError('generatePairingCode: now must be a finite timestamp (ms).');
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) throw new TypeError('generatePairingCode: ttlMs must be positive.');
  const n = typeof random === 'function' ? Math.floor(Math.abs(random()) % 1_000_000) : randomInt(0, 1_000_000);
  const code = String(n).padStart(PAIRING_CODE_LENGTH, '0');
  return { code, expiresAt: now + ttlMs, ttlMs };
}

/**
 * verifyPairing(code, entered, expiry[, now]) -> { ok, reason }
 * Reasons: 'ok' | 'no-code' | 'expired' | 'mismatch' | 'malformed'.
 * Comparison is constant-time for equal-length inputs; spaces/dashes typed by
 * the user ("123 456") are ignored.
 */
export function verifyPairing(code, entered, expiry, now = Date.now()) {
  const clean = (v) => String(v ?? '').replace(/[\s-]/g, '');
  const expected = clean(code);
  const got = clean(entered);
  if (!expected) return { ok: false, reason: 'no-code' };
  if (!/^\d+$/.test(got) || got.length !== expected.length) return { ok: false, reason: 'malformed' };
  if (expiry != null) {
    if (!Number.isFinite(expiry)) return { ok: false, reason: 'malformed' };
    if (now > expiry) return { ok: false, reason: 'expired' };
  }
  const a = Buffer.from(expected);
  const b = Buffer.from(got);
  const ok = a.length === b.length && timingSafeEqual(a, b);
  return ok ? { ok: true, reason: 'ok' } : { ok: false, reason: 'mismatch' };
}

// ---------------------------------------------------------------------------
// Local fallback Hinglish reminder parser (see TODO at top of file).
// Handles: kal/aaj/parso, subah/dopahar/shaam/raat, "9 baje", "9:30 baje",
// "2 ghante baad", "30 minute baad", and the "yaad dilana/dila dena" trigger.
// ---------------------------------------------------------------------------
const DAY_WORDS = [
  [/\bparso(?:n)?\b/i, 2],
  [/\bkal\b/i, 1],
  [/\baaj\b/i, 0],
  [/\btomorrow\b/i, 1],
  [/\btoday\b/i, 0],
];
const PERIOD_WORDS = [
  [/\b(subah|morning)\b/i, 'am'],
  [/\b(dopahar|afternoon)\b/i, 'pm'],
  [/\b(shaam|sham|evening)\b/i, 'pm'],
  [/\b(raat|night)\b/i, 'pm'],
];

function applyPeriod(hour, period) {
  if (period === 'pm' && hour < 12) return hour + 12;
  if (period === 'am' && hour === 12) return 0;
  return hour;
}

/** Extract { at, rest } time info from text; at is ms or null, rest is text minus time phrases. */
function extractTime(text, now) {
  let rest = ` ${text} `;
  let at = null;

  // Relative: "in 30 minutes", "2 ghante baad", "30 minute baad", "ek ghante baad".
  const rel = rest.match(/\b(?:in\s+)?(\d+|ek|aadha|aadhe)\s*(minutes?|mins?|minute|ghante|ghanta|hours?|hrs?)\s*(?:baad|later)?\b/i);
  const relExplicit = rel && (/\bin\s+\d/i.test(rel[0]) || /\bbaad\b/i.test(rel[0]) || /\blater\b/i.test(rel[0]));
  if (rel && relExplicit) {
    const amount = /ek/i.test(rel[1]) ? 1 : /aadha|aadhe/i.test(rel[1]) ? 0.5 : Number(rel[1]);
    const isHour = /ghant|hour|hr/i.test(rel[2]);
    at = now + amount * (isHour ? 3_600_000 : 60_000);
    rest = rest.replace(rel[0], ' ');
    return { at, rest: rest.trim() };
  }

  let dayOffset = null;
  for (const [re, offset] of DAY_WORDS) {
    if (re.test(rest)) {
      dayOffset = offset;
      rest = rest.replace(re, ' ');
      break;
    }
  }
  let period = null;
  for (const [re, p] of PERIOD_WORDS) {
    if (re.test(rest)) {
      period = p;
      rest = rest.replace(re, ' ');
      break;
    }
  }

  // Clock time: "9 baje", "9:30 baje", "9pm", "9:30 pm", "at 9", "9.30 baje".
  const clock = rest.match(/\b(?:at\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(baje|am|pm)?\b/i);
  const hasClock = clock && (clock[3] || clock[2] || /^at\s/i.test(clock[0].trim()) || dayOffset != null || period != null);
  if (hasClock) {
    let hour = Number(clock[1]);
    const minute = clock[2] ? Number(clock[2]) : 0;
    if (hour <= 23 && minute <= 59) {
      const suffix = (clock[3] || '').toLowerCase();
      if (suffix === 'pm' || suffix === 'am') hour = applyPeriod(hour, suffix);
      else if (period) hour = applyPeriod(hour, period);
      const d = new Date(now);
      d.setHours(hour, minute, 0, 0);
      if (dayOffset != null) d.setDate(d.getDate() + dayOffset);
      else if (d.getTime() <= now) d.setDate(d.getDate() + 1); // bare past time => tomorrow
      at = d.getTime();
      rest = rest.replace(clock[0], ' ');
    }
  } else if (dayOffset != null) {
    // Day word but no clock: default to 9:00 that day (subah) / period defaults.
    const d = new Date(now);
    d.setHours(period === 'pm' ? 18 : 9, 0, 0, 0);
    d.setDate(d.getDate() + dayOffset);
    at = d.getTime();
  }
  return { at, rest: rest.trim() };
}

const cleanTitle = (s) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s:,-]+|[\s:,-]+$/g, '')
    .replace(/\b(please|plz|kripya)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Fallback Hinglish reminder parse. Returns { title, at } or null when the text
 * carries no reminder trigger. Kept small on purpose; adv-hinglish.mjs will own
 * the full grammar (see TODO at top).
 */
export function parseHinglishReminderFallback(text, now = Date.now()) {
  const raw = String(text ?? '').trim();
  if (!/\b(yaad\s+dila(?:na|na\s+hai|dena|do)?|reminder|remind)\b/i.test(raw)) return null;
  let body = raw.replace(/\b(yaad\s+dila(?:na|dena|do)?|yaad\s+dilana\s+hai)\b/gi, ' ').replace(/\b(mujhe|muje|mein|ko)\b/gi, ' ');
  const { at, rest } = extractTime(body, now);
  body = cleanTitle(rest.replace(/\b(remind|reminder)\b/gi, ' '));
  return { title: body || 'Reminder', at };
}

/**
 * parsePhoneMessage(text, now) -> { kind: 'reminder'|'task'|'chat', title, at }
 *  - "task: ..." / "todo: ..." / "kaam: ..."        -> task (at may still be parsed)
 *  - "remind me tomorrow at 9 to call mom"           -> reminder
 *  - "kal 9 baje yaad dilana call karna hai"         -> reminder (fallback parser)
 *  - anything else                                   -> chat (title = the text, at = null)
 * Pure function: no network, no storage. Callers decide what to do with the result,
 * and must check the bridge is enabled before acting on a phone-originated message.
 */
export function parsePhoneMessage(text, now = Date.now()) {
  const raw = String(text ?? '').trim();
  if (!raw) return { kind: 'chat', title: '', at: null };

  const taskMatch = raw.match(/^(?:task|todo|kaam)\s*:\s*(.+)$/is);
  if (taskMatch) {
    const { at, rest } = extractTime(taskMatch[1], now);
    return { kind: 'task', title: cleanTitle(rest) || cleanTitle(taskMatch[1]), at };
  }

  if (/^remind\s+me\b/i.test(raw) || /\breminder\b/i.test(raw)) {
    const body = raw.replace(/^remind\s+me\b/i, ' ').replace(/\breminder\b/gi, ' ');
    const { at, rest } = extractTime(body, now);
    const title = cleanTitle(rest.replace(/^(to|about|that)\s+/i, '').replace(/\b(to|about)\b\s*$/i, ''));
    return { kind: 'reminder', title: title || 'Reminder', at };
  }

  const hinglish = parseHinglishReminderFallback(raw, now);
  if (hinglish) return { kind: 'reminder', title: hinglish.title, at: hinglish.at };

  return { kind: 'chat', title: raw, at: null };
}

/**
 * Entry point a transport would call. Disabled bridge => a disabled decision and
 * the message is NOT acted on (not even parsed into a reminder). Enabled => the
 * parsed message. Still no network: sending the reply is the transport's job.
 */
export function handlePhoneMessage(config, text, now = Date.now()) {
  const decision = phoneBridgeDecision(config);
  if (!decision.allowed) return { ...decision, parsed: null };
  return { ...decision, parsed: parsePhoneMessage(text, now) };
}

const fmtWhen = (at) =>
  new Date(at).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

/** Outbound Hinglish confirmation text for a parsed/acted-on phone message. */
export function formatResult(result, { ok = true } = {}) {
  if (!result || typeof result !== 'object') return 'Samajh nahi aaya, dobara bhejo.';
  if (result.reason === 'disabled' || result.allowed === false) {
    return 'PhoneBridge abhi band hai, isliye kuch set nahi hua. Pehle desktop settings me ise on karo.';
  }
  const parsed = result.parsed ?? result;
  if (!ok) return `Ho nahi paya: ${parsed.title || 'ye kaam'}. Desktop par check karo.`;
  if (parsed.kind === 'reminder') {
    return parsed.at
      ? `Theek hai, "${parsed.title}" ka reminder set kar diya — ${fmtWhen(parsed.at)} par yaad dila dunga.`
      : `Theek hai, "${parsed.title}" ka reminder note kar liya. Samay pakka nahi mila, desktop par time set kar lena.`;
  }
  if (parsed.kind === 'task') {
    return parsed.at
      ? `Theek hai, task add kar diya: "${parsed.title}" — ${fmtWhen(parsed.at)} tak.`
      : `Theek hai, task add kar diya: "${parsed.title}".`;
  }
  return `Mil gaya: "${parsed.title}". Desktop agent ko bhej diya hai.`;
}
