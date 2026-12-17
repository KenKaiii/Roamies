// Advanced fork (P1): offline Hindi voice via Piper (free, runs on the user's own machine) with an honest
// text fallback when Piper or its Hindi model isn't installed — never a silent failure, never a paid voice.
// This module only plans speech; actually spawning Piper belongs to the caller that owns the audio device.
// Also the custom wake phrase ("Suno Roamie" by default): validated here so a phrase that would fire on
// everyday talk is refused with a Hinglish reason before it is saved.

export const DEFAULT_PIPER_CONFIG = Object.freeze({
  enabled: false, // opt-in: the user installs Piper + a Hindi .onnx voice first, then turns this on
  binaryPath: 'piper', // bare name = look it up on PATH; a full path is checked on disk
  modelPath: '', // e.g. ~/voices/hi_IN-….onnx — empty means "not set up yet"
});
export const DEFAULT_WAKE_PHRASE = 'Suno Roamie';
export const DEFAULT_WAKE_CONFIG = Object.freeze({ enabled: true, phrase: DEFAULT_WAKE_PHRASE });

export function normalizePiperConfig(config = {}) {
  const c = config ?? {};
  return {
    enabled: c.enabled === true,
    binaryPath: String(c.binaryPath ?? DEFAULT_PIPER_CONFIG.binaryPath).trim() || DEFAULT_PIPER_CONFIG.binaryPath,
    modelPath: String(c.modelPath ?? '').trim(),
  };
}

const existsWith = (fsLike, path) => {
  try {
    if (typeof fsLike === 'function') return !!fsLike(path);
    if (fsLike && typeof fsLike.existsSync === 'function') return !!fsLike.existsSync(path);
    if (fsLike && typeof fsLike.statSync === 'function') {
      fsLike.statSync(path);
      return true;
    }
  } catch {
    return false;
  }
  return null; // no fs given: unknown, not "missing"
};

/**
 * Is Piper usable with this config? fsLike is injectable for tests: a function(path)→bool or an object with
 * existsSync/statSync (node:fs fits). Called as checkPiperAvailability(config, fsLike); the fs may also be the
 * only argument, meaning the default config. A bare binary name ("piper") can't be checked on disk, so
 * binaryFound is null (unknown) rather than false.
 */
export function checkPiperAvailability(config = DEFAULT_PIPER_CONFIG, fsLike = null) {
  if (fsLike == null && (typeof config === 'function' || config?.existsSync || config?.statSync)) {
    fsLike = config;
    config = DEFAULT_PIPER_CONFIG;
  }
  const c = normalizePiperConfig(config);
  const missing = [];
  if (!c.enabled) missing.push('disabled');
  const bareName = !/[\\/]/.test(c.binaryPath);
  const binaryFound = bareName ? null : existsWith(fsLike, c.binaryPath);
  if (binaryFound === false) missing.push('binary');
  const modelFound = c.modelPath ? existsWith(fsLike, c.modelPath) : false;
  if (!c.modelPath || modelFound === false) missing.push('model');
  const available = missing.length === 0;
  const message = available
    ? 'Piper Hindi voice taiyaar hai.'
    : !c.enabled
      ? 'Piper Hindi voice abhi on nahi hai, isliye jawab text me milega.'
      : missing.includes('binary')
        ? 'Piper installed nahi mila, isliye jawab text me milega. Piper install karke binary ka path set karo.'
        : 'Piper ka Hindi model nahi mila, isliye jawab text me milega. Hindi .onnx model download karke uska path set karo.';
  return { available, enabled: c.enabled, binaryPath: c.binaryPath, modelPath: c.modelPath, binaryFound, modelFound, missing, message };
}

/**
 * Plan one utterance: { provider: 'piper', text, binaryPath, modelPath, args } when Piper looks usable, else
 * { provider: 'fallback-text', text, message } with the Hinglish reason to show the user. Pass fsLike to verify
 * paths on disk; without it, a configured binary+model is taken at face value.
 */
export function speakPlan(text, config = DEFAULT_PIPER_CONFIG, fsLike = null) {
  const clean = String(text ?? '').trim();
  if (!clean) return { provider: 'fallback-text', text: '', message: 'Bolne ke liye kuch hai hi nahi.' };
  const check = checkPiperAvailability(config, fsLike);
  if (!check.available) return { provider: 'fallback-text', text: clean, message: check.message, missing: check.missing };
  return {
    provider: 'piper',
    text: clean,
    binaryPath: check.binaryPath,
    modelPath: check.modelPath,
    args: ['--model', check.modelPath, '--output_file', '-'],
    message: null,
  };
}

// Words said all day: alone (or as the whole phrase) they would wake Roamies by mistake.
const COMMON_WAKE_WORDS = new Set([
  'suno',
  'hello',
  'hi',
  'hey',
  'okay',
  'ok',
  'haan',
  'nahi',
  'theek',
  'batao',
  'thanks',
  'sorry',
  'listen',
  'siri',
  'alexa',
  'google',
  'computer',
  'bhai',
  'yaar',
]);

/**
 * Validate a custom wake phrase. "Suno Roamie" and other 1–4 word letter-only phrases pass, normalised to
 * Title Case; digits/punctuation, a lone everyday word ("suno", "hello") and over-long phrases are refused.
 * Returns { ok: true, phrase } or { ok: false, why } with the reason in Hinglish.
 */
export function validateWakePhrase(phrase) {
  const raw = String(phrase ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!raw) return { ok: false, why: 'Wake phrase khaali nahi ho sakta. Kuch aisa rakho: "Suno Roamie".' };
  if (/[^\p{L}\p{M}\s'-]/u.test(raw)) return { ok: false, why: 'Wake phrase me sirf akshar chalenge, number ya symbol nahi.' }; // \p{M}: Devanagari vowel signs
  const words = raw.split(' ');
  if (words.length > 4) return { ok: false, why: 'Wake phrase zyada lamba hai. 4 shabdon tak rakho, jaise "Suno Roamie".' };
  if (words.some((w) => w.replace(/['-]/g, '').length < 2)) {
    return { ok: false, why: 'Har shabd kam se kam 2 akshar ka rakho, warna galti se sun lega.' };
  }
  if (words.length === 1 && COMMON_WAKE_WORDS.has(words[0].toLowerCase())) {
    return {
      ok: false,
      why: `"${words[0]}" roz ki baat-cheet me aata hai, main galti se jaag jaunga. Naam jaisa kuch rakho, jaise "Suno Roamie".`,
    };
  }
  if (words.every((w) => COMMON_WAKE_WORDS.has(w.toLowerCase()))) {
    return { ok: false, why: 'Ye phrase roz ki baat-cheet jaisa hai, main galti se jaag jaunga. Ek naam jodo, jaise "Suno Roamie".' };
  }
  const clean = words.map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join(' ');
  if (clean.length > 40) return { ok: false, why: 'Wake phrase zyada lamba hai. Chhota rakho, jaise "Suno Roamie".' };
  return { ok: true, phrase: clean };
}

/** Saved wake config → a usable one: an invalid saved phrase falls back to the default, never to nothing. */
export function normalizeWakeConfig(config = {}) {
  const check = validateWakePhrase(config?.phrase ?? DEFAULT_WAKE_PHRASE);
  return { enabled: config?.enabled !== false, phrase: check.ok ? check.phrase : DEFAULT_WAKE_PHRASE };
}
