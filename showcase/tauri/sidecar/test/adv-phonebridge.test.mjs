// P9 PhoneBridge: disabled by default, pairing, Hinglish/English parsing, no network.
// Run: node test/adv-phonebridge.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  assertPhoneBridgeEnabled,
  DEFAULT_PHONE_BRIDGE_CONFIG,
  defaultPhoneBridgeConfig,
  formatResult,
  generatePairingCode,
  handlePhoneMessage,
  normalizePhoneBridgeConfig,
  PAIRING_TTL_MS,
  parseHinglishReminderFallback,
  parsePhoneMessage,
  phoneBridgeDecision,
  verifyPairing,
} from '../adv-phonebridge.mjs';

let n = 0;
const eq = (a, b, m) => {
  assert.equal(a, b, m);
  n++;
};
const deep = (a, b, m) => {
  assert.deepEqual(a, b, m);
  n++;
};
const ok = (v, m) => {
  assert.ok(v, m);
  n++;
};
const match = (s, re, m) => {
  assert.match(s, re, m);
  n++;
};
const throws = (fn, re, m) => {
  assert.throws(fn, re, m);
  n++;
};

const now = new Date(2026, 11, 17, 8, 0, 0).getTime(); // 17 Dec 2026, 08:00 local
const at = (d, h, mi = 0) => new Date(2026, 11, d, h, mi, 0).getTime();

// --- Config: disabled by default -------------------------------------------
eq(DEFAULT_PHONE_BRIDGE_CONFIG.enabled, false, 'disabled by default');
eq(DEFAULT_PHONE_BRIDGE_CONFIG.channel, 'telegram');
eq(DEFAULT_PHONE_BRIDGE_CONFIG.pairingCode, null);
deep(defaultPhoneBridgeConfig(), { ...DEFAULT_PHONE_BRIDGE_CONFIG });
eq(normalizePhoneBridgeConfig().enabled, false, 'empty config stays disabled');
eq(normalizePhoneBridgeConfig({ enabled: 'yes' }).enabled, false, 'only explicit true enables');
eq(normalizePhoneBridgeConfig({ enabled: true, channel: 'whatsapp' }).channel, 'whatsapp');
throws(() => normalizePhoneBridgeConfig({ channel: 'sms' }), /channel must be one of/);
throws(() => normalizePhoneBridgeConfig(null), /must be an object/);
throws(() => normalizePhoneBridgeConfig([]), /must be an object/);
// A stray token field can never ride along in the config.
eq('botToken' in normalizePhoneBridgeConfig({ enabled: true, botToken: 'x' }), false, 'unknown keys dropped');

// --- Disabled decision / guard ---------------------------------------------
const d = phoneBridgeDecision({});
eq(d.allowed, false);
eq(d.reason, 'disabled');
match(d.message, /band hai/);
eq(phoneBridgeDecision({ enabled: true }).allowed, true);
eq(phoneBridgeDecision({ channel: 'nope' }).reason, 'invalid-config');
throws(
  () => assertPhoneBridgeEnabled({}),
  (e) => e.code === 'PHONE_BRIDGE_DISABLED',
);
eq(assertPhoneBridgeEnabled({ enabled: true, channel: 'whatsapp' }).channel, 'whatsapp');

// Disabled bridge does not even parse/act on a phone message.
const blocked = handlePhoneMessage({}, 'kal 9 baje yaad dilana call karna', now);
eq(blocked.allowed, false);
eq(blocked.parsed, null);
const allowed = handlePhoneMessage({ enabled: true }, 'kal 9 baje yaad dilana call karna', now);
eq(allowed.allowed, true);
eq(allowed.parsed.kind, 'reminder');

// --- Pairing codes -----------------------------------------------------------
const gen = generatePairingCode({ now, random: () => 42137 });
eq(gen.code, '042137', 'zero-padded 6 digits');
eq(gen.expiresAt, now + PAIRING_TTL_MS);
match(generatePairingCode({ now }).code, /^\d{6}$/, 'crypto default is 6 digits');
throws(() => generatePairingCode({ now: NaN }), /finite/);
throws(() => generatePairingCode({ now, ttlMs: 0 }), /positive/);
deep(verifyPairing(gen.code, '042137', gen.expiresAt, now), { ok: true, reason: 'ok' });
eq(verifyPairing(gen.code, '042 137', gen.expiresAt, now).ok, true, 'spaces typed by user ignored');
eq(verifyPairing(gen.code, '042-137', gen.expiresAt, now).ok, true, 'dashes ignored');
eq(verifyPairing(gen.code, '999999', gen.expiresAt, now).reason, 'mismatch');
eq(verifyPairing(gen.code, '042137', gen.expiresAt, gen.expiresAt + 1).reason, 'expired');
eq(verifyPairing(gen.code, 'abc', gen.expiresAt, now).reason, 'malformed');
eq(verifyPairing(gen.code, '12345', gen.expiresAt, now).reason, 'malformed');
eq(verifyPairing(null, '042137', gen.expiresAt, now).reason, 'no-code');
eq(verifyPairing('', '042137', null, now).reason, 'no-code');
eq(verifyPairing(gen.code, '042137', null, now).ok, true, 'no expiry recorded still verifies');

// --- English reminders -------------------------------------------------------
let p = parsePhoneMessage('remind me tomorrow at 9 to call mom', now);
eq(p.kind, 'reminder');
eq(p.title, 'call mom');
eq(p.at, at(18, 9));
p = parsePhoneMessage('remind me at 5pm to submit the form', now);
eq(p.kind, 'reminder');
eq(p.title, 'submit the form');
eq(p.at, at(17, 17));
p = parsePhoneMessage('remind me in 30 minutes to drink water', now);
eq(p.kind, 'reminder');
eq(p.title, 'drink water');
eq(p.at, now + 30 * 60_000);
p = parsePhoneMessage('remind me at 7 to stretch', now); // 7am already past at 08:00
eq(p.at, at(18, 7), 'bare past time rolls to tomorrow');
p = parsePhoneMessage('remind me tomorrow to buy milk', now);
eq(p.at, at(18, 9), 'day word without clock defaults to 9am');
eq(p.title, 'buy milk');

// --- Hinglish reminders (local fallback parser) ------------------------------
p = parsePhoneMessage('kal 9 baje yaad dilana call karna hai', now);
eq(p.kind, 'reminder');
eq(p.at, at(18, 9));
match(p.title, /call karna/);
p = parsePhoneMessage('kal subah 9 baje yaad dilana MCA assignment submit karna', now);
eq(p.at, at(18, 9));
match(p.title, /MCA assignment/);
p = parsePhoneMessage('aaj shaam 6 baje yaad dilana video check karna', now);
eq(p.at, at(17, 18), 'shaam 6 = 18:00 today');
match(p.title, /video check/);
p = parsePhoneMessage('2 ghante baad yaad dilana dawai lena', now);
eq(p.at, now + 2 * 3_600_000);
match(p.title, /dawai/);
p = parsePhoneMessage('parso 10:30 baje yaad dila dena viva ki taiyari', now);
eq(p.at, at(19, 10, 30));
match(p.title, /viva/);
eq(parseHinglishReminderFallback('hello bhai', now), null, 'no trigger, no reminder');
ok(parseHinglishReminderFallback('yaad dilana kuch', now), 'trigger alone still parses');

// --- Tasks and chat ----------------------------------------------------------
p = parsePhoneMessage('task: resume bhejna kal 10 baje', now);
eq(p.kind, 'task');
eq(p.at, at(18, 10));
match(p.title, /resume bhejna/);
p = parsePhoneMessage('todo: groceries', now);
eq(p.kind, 'task');
eq(p.title, 'groceries');
eq(p.at, null);
p = parsePhoneMessage('kaam: bill bharna', now);
eq(p.kind, 'task');
match(p.title, /bill/);
p = parsePhoneMessage('hello, kya haal hai?', now);
eq(p.kind, 'chat');
eq(p.title, 'hello, kya haal hai?');
eq(p.at, null);
deep(parsePhoneMessage('   ', now), { kind: 'chat', title: '', at: null });
deep(parsePhoneMessage(null, now), { kind: 'chat', title: '', at: null });

// --- Outbound Hinglish formatting --------------------------------------------
match(formatResult(parsePhoneMessage('kal 9 baje yaad dilana call karna', now)), /reminder set kar diya/);
match(formatResult({ kind: 'reminder', title: 'x', at: null }), /time set kar lena/);
match(formatResult({ kind: 'task', title: 'bill', at: null }), /task add kar diya/);
match(formatResult({ kind: 'chat', title: 'hi', at: null }), /Mil gaya/);
match(formatResult(blocked), /band hai/);
match(formatResult({ kind: 'task', title: 'bill', at: null }, { ok: false }), /Ho nahi paya/);
match(formatResult(null), /dobara bhejo/);

// --- No network, ever ---------------------------------------------------------
const src = fs.readFileSync(new URL('../adv-phonebridge.mjs', import.meta.url), 'utf8');
eq(
  /\bfetch\s*\(|node:http|node:https|node:net|XMLHttpRequest|WebSocket/.test(src),
  false,
  'phonebridge module must contain no network calls',
);
match(src, /TODO\(adv-hinglish\)/, 'TODO wiring note for adv-hinglish is present');
eq(/from '\.\/adv-hinglish/.test(src), false, 'must not import adv-hinglish yet (parallel worker)');

console.log(`adv-phonebridge ok (${n} assertions)`);
