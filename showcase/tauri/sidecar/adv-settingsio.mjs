// P10 Settings export/import (Roamies Advanced fork) — AGPL-3.0-only.
// Export strips every secret-looking key recursively, so an exported file is safe
// to share/back up. Import strips secrets again (an imported file can never plant
// a token), deep-merges over the current settings, and validates the result.
// Current secrets already on this machine survive an import untouched, because
// the imported copy simply has no secret keys to overwrite them with.

export const SETTINGS_EXPORT_VERSION = 1;
const MAX_DEPTH = 12;
const MAX_KEYS = 2000;

// Normalised key (lowercase, alphanumerics only) is secret if it contains one of
// these, or is exactly "auth"/"cookie". Substring matching on the normalised key
// catches apiKey / api_key / API-KEY / xApiKey alike, while "author" stays safe
// (it contains "auth" but is not exactly "auth", and matches nothing else).
const SECRET_SUBSTRINGS = [
  'apikey',
  'token',
  'password',
  'passwd',
  'secret',
  'privatekey',
  'credential',
  'accesskey',
  'sessionid',
  'refreshtoken',
  'accesstoken',
  'clientsecret',
  'signingkey',
  'encryptionkey',
];
const SECRET_EXACT = new Set(['auth', 'cookie', 'cookies', 'pin', 'otp']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isSecretKey(key) {
  const norm = String(key)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  if (!norm) return false;
  if (SECRET_EXACT.has(norm)) return true;
  return SECRET_SUBSTRINGS.some((s) => norm.includes(s));
}

const isPlainObject = (v) =>
  v != null &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

function stripValue(value, depth, seen, counter) {
  if (value == null) return value;
  const t = typeof value;
  if (t === 'string' || t === 'boolean') return value;
  if (t === 'number') return Number.isFinite(value) ? value : null;
  if (t !== 'object') return undefined; // functions/symbols/bigint: not JSON, dropped
  if (depth > MAX_DEPTH) throw new TypeError(`Settings are nested too deeply (over ${MAX_DEPTH} levels).`);
  if (seen.has(value)) throw new TypeError('Settings contain a circular reference and cannot be exported/imported.');
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => {
        const v = stripValue(item, depth + 1, seen, counter);
        return v === undefined ? null : v;
      });
    }
    if (!isPlainObject(value)) return undefined; // Date/Map/class instances: dropped, not guessed
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (++counter.n > MAX_KEYS) throw new TypeError(`Settings have too many keys (over ${MAX_KEYS}).`);
      if (FORBIDDEN_KEYS.has(k) || isSecretKey(k)) continue;
      const stripped = stripValue(v, depth + 1, seen, counter);
      if (stripped !== undefined) out[k] = stripped;
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

/** Deep copy of `value` with every secret-looking key removed, at any depth. */
export function stripSecrets(value) {
  if (!isPlainObject(value) && !Array.isArray(value)) {
    throw new TypeError('stripSecrets expects a settings object or array.');
  }
  return stripValue(value, 0, new Set(), { n: 0 });
}

/**
 * exportSettings(settings) -> { version, exportedAt, settings }
 * The envelope is what importSettings() accepts (it also accepts a bare object).
 * Secrets are stripped; the input object is never mutated.
 */
export function exportSettings(settings, { now = Date.now() } = {}) {
  if (!isPlainObject(settings)) throw new TypeError('exportSettings expects a settings object.');
  return {
    version: SETTINGS_EXPORT_VERSION,
    exportedAt: new Date(now).toISOString(),
    settings: stripSecrets(settings),
  };
}

export const exportSettingsJson = (settings, opts) => JSON.stringify(exportSettings(settings, opts), null, 2);

// Known-key validation: only keys we understand are type-checked; unknown keys
// pass through (forward compatibility), secret keys never do.
const KNOWN_VALIDATORS = {
  enabled: (v) => typeof v === 'boolean' || 'must be true or false',
  channel: (v) => ['telegram', 'whatsapp'].includes(v) || 'must be "telegram" or "whatsapp"',
  language: (v) => (typeof v === 'string' && v.length >= 2 && v.length <= 35) || 'must be a language code string',
  theme: (v) => (typeof v === 'string' && v.length <= 40) || 'must be a short string',
  volume: (v) => (typeof v === 'number' && v >= 0 && v <= 1) || 'must be a number between 0 and 1',
  voiceEnabled: (v) => typeof v === 'boolean' || 'must be true or false',
  liteMode: (v) => typeof v === 'boolean' || 'must be true or false',
};

function validateKnown(obj, path, errors) {
  for (const [k, v] of Object.entries(obj)) {
    const check = KNOWN_VALIDATORS[k];
    if (check) {
      const r = check(v);
      if (r !== true) errors.push(`${path ? `${path}.` : ''}${k} ${r}`);
    }
    if (isPlainObject(v)) validateKnown(v, path ? `${path}.${k}` : k, errors);
  }
}

function deepMerge(current, incoming) {
  const out = { ...current };
  for (const [k, v] of Object.entries(incoming)) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    out[k] = isPlainObject(v) && isPlainObject(out[k]) ? deepMerge(out[k], v) : v;
  }
  return out;
}

/**
 * importSettings(json, current) -> merged settings (new object; inputs untouched).
 * `json` may be a JSON string, an exportSettings() envelope, or a bare object.
 * Secrets in the import are stripped, so current on-machine secrets are preserved.
 * Throws TypeError with a readable message on malformed input or invalid known keys.
 */
export function importSettings(json, current = {}) {
  if (!isPlainObject(current)) throw new TypeError('importSettings: current settings must be an object.');
  let parsed = json;
  if (typeof json === 'string') {
    try {
      parsed = JSON.parse(json);
    } catch {
      throw new TypeError('Import failed: that is not valid JSON.');
    }
  }
  if (!isPlainObject(parsed)) throw new TypeError('Import failed: settings must be a JSON object.');
  // Unwrap our own export envelope; a bare object with a "settings" key that is
  // not an envelope (no version) is treated as ordinary settings.
  let incoming = parsed;
  if (isPlainObject(parsed.settings) && 'version' in parsed) {
    if (parsed.version !== SETTINGS_EXPORT_VERSION) {
      throw new TypeError(
        `Import failed: unsupported settings export version ${parsed.version} (this build reads version ${SETTINGS_EXPORT_VERSION}).`,
      );
    }
    incoming = parsed.settings;
  }
  const clean = stripSecrets(incoming);
  const errors = [];
  validateKnown(clean, '', errors);
  if (errors.length) throw new TypeError(`Import failed: ${errors.join('; ')}.`);
  // Current is copied as-is (its secrets stay); only the import was stripped.
  return deepMerge(structuredClone(current), clean);
}
