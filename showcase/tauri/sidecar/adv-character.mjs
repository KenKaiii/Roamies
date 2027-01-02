// SPDX-License-Identifier: AGPL-3.0-only
// Roamies Advanced (P6): mascot character config.
// A character is plain data — name, colours, expressions, Hinglish idle
// lines and an explicit ipSafe flag — so users can reskin the companion
// without code. The shipped preset (SAMPLE_MASCOT) is an original design.
// FAN_TRIBUTE_LOOKS lists look-alike directions people ask for, each flagged
// with its IP risk: they are documentation of what NOT to ship, never assets.
// This module gives no legal advice; ipSafe is the author's own declaration.

/** Expression names the renderer knows how to draw. Custom slugs warn. */
export const KNOWN_EXPRESSIONS = Object.freeze([
  'neutral',
  'happy',
  'excited',
  'thinking',
  'curious',
  'surprised',
  'sleepy',
  'sad',
  'proud',
  'celebrating',
  'worried',
]);

const HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const SLUG_RE = /^[a-z][a-z0-9-]*$/;
// Names that belong to famous franchises: claiming ipSafe under one of these
// is an error, using one at all is at least a warning. Nominative list only.
const FRANCHISE_NAMES = new Set([
  'pikachu',
  'mario',
  'luigi',
  'sonic',
  'mickey mouse',
  'minnie mouse',
  'donald duck',
  'spider-man',
  'spiderman',
  'batman',
  'superman',
  'hello kitty',
  'doraemon',
  'shinchan',
  'shin-chan',
  'chhota bheem',
  'motu',
  'patlu',
  'ben 10',
  'naruto',
  'goku',
  'luffy',
  'elsa',
]);
// Rough Hinglish signal: common Roman-Hindi words or any Devanagari.
const HINGLISH_RE =
  /[\u0900-\u097F]|\b(hai|hain|karo|kar|bolo|chalo|arre|wah|thoda|bahut|kuch|aaj|kal|yaad|kaam|dost|bhai|paani|khana|theek|accha|mast|tension|shuru|ruk|sun|dekho|samjha|maza|dhyaan)\b/i;

function normaliseHex(value) {
  const hex = value.slice(1).toUpperCase();
  return '#' + (hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex);
}

/**
 * Validates a character config:
 * { name, colours: { primary, accent }, expressions: [], idleLines: [], ipSafe }
 * (US spelling `colors` is accepted and normalised to `colours`.)
 * Returns { ok, errors, warnings, character } where character is a
 * normalised copy when ok, else null. Never throws on bad config data.
 */
export function validateCharacter(cfg) {
  const errors = [];
  const warnings = [];
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
    return { ok: false, errors: ['character config must be an object'], warnings, character: null };
  }

  // name
  let name = null;
  if (typeof cfg.name !== 'string' || !cfg.name.trim()) errors.push('name must be a non-empty string');
  else if (cfg.name.trim().length > 40) errors.push('name must be at most 40 characters');
  else name = cfg.name.trim();

  // colours
  const rawColours = cfg.colours ?? cfg.colors;
  let colours = null;
  if (!rawColours || typeof rawColours !== 'object' || Array.isArray(rawColours)) {
    errors.push('colours must be an object { primary, accent }');
  } else {
    colours = {};
    for (const key of ['primary', 'accent']) {
      const v = rawColours[key];
      if (typeof v !== 'string' || !HEX_RE.test(v.trim())) {
        errors.push(`colours.${key} must be a hex colour like #FF8A3D`);
      } else colours[key] = normaliseHex(v.trim());
    }
    if (colours.primary && colours.accent && colours.primary === colours.accent) {
      warnings.push('colours.primary and colours.accent are identical; the mascot will look flat');
    }
  }

  // expressions
  let expressions = null;
  if (!Array.isArray(cfg.expressions) || !cfg.expressions.length) {
    errors.push('expressions must be a non-empty array');
  } else if (cfg.expressions.some((e) => typeof e !== 'string' || !SLUG_RE.test(e))) {
    errors.push('every expression must be a lowercase slug like "happy" or "star-eyes"');
  } else {
    expressions = [...new Set(cfg.expressions)];
    if (expressions.length !== cfg.expressions.length) warnings.push('duplicate expressions were removed');
    for (const e of expressions) {
      if (!KNOWN_EXPRESSIONS.includes(e)) warnings.push(`unknown expression "${e}"; the renderer may fall back to neutral`);
    }
    if (!expressions.includes('neutral')) warnings.push('no "neutral" expression; idle state will use the first expression');
  }

  // idle lines (Hinglish)
  let idleLines = null;
  if (!Array.isArray(cfg.idleLines) || !cfg.idleLines.length) {
    errors.push('idleLines must be a non-empty array of Hinglish strings');
  } else if (cfg.idleLines.some((l) => typeof l !== 'string' || !l.trim())) {
    errors.push('every idle line must be a non-empty string');
  } else if (cfg.idleLines.some((l) => l.trim().length > 140)) {
    errors.push('every idle line must be at most 140 characters');
  } else {
    idleLines = cfg.idleLines.map((l) => l.trim());
    if (!idleLines.some((l) => HINGLISH_RE.test(l))) {
      warnings.push('no idle line looks like Hinglish; idleLines are meant to be Hinglish');
    }
  }

  // ipSafe declaration
  let ipSafe = null;
  if (typeof cfg.ipSafe !== 'boolean') errors.push('ipSafe must be a boolean (true only for an original design)');
  else {
    ipSafe = cfg.ipSafe;
    if (!ipSafe) warnings.push('ipSafe is false: this character must not ship as a built-in look');
  }
  if (name && FRANCHISE_NAMES.has(name.toLowerCase())) {
    if (ipSafe === true) errors.push(`name "${name}" belongs to an existing franchise; ipSafe cannot be true`);
    else warnings.push(`name "${name}" belongs to an existing franchise`);
  }

  const ok = errors.length === 0;
  return {
    ok,
    errors,
    warnings,
    character: ok
      ? {
          name,
          colours,
          expressions,
          idleLines,
          ipSafe,
          ...(typeof cfg.description === 'string' ? { description: cfg.description } : {}),
          ...(typeof cfg.species === 'string' ? { species: cfg.species } : {}),
        }
      : null,
  };
}

/** Like validateCharacter, but throws one Error listing every problem. */
export function assertCharacter(cfg) {
  const { ok, errors, character } = validateCharacter(cfg);
  if (!ok) throw new Error(`invalid character config: ${errors.join('; ')}`);
  return character;
}

/**
 * The original shipped mascot: a small comet sprite with a tail-scarf.
 * Invented for Roamies Advanced; not based on any franchise character.
 */
export const SAMPLE_MASCOT = Object.freeze({
  name: 'Chotu Comet',
  species: 'original comet sprite',
  description: 'A round little comet with a teal tail-scarf who keeps the user company while agents work.',
  colours: Object.freeze({ primary: '#FF8A3D', accent: '#2EC4B6' }),
  expressions: Object.freeze([...KNOWN_EXPRESSIONS]),
  idleLines: Object.freeze([
    'Arre wah, aaj kuch naya seekhte hain!',
    'Thoda sa break le lo, paani pi lo.',
    'Main yahin hoon, jab bolo tab shuru karte hain.',
    'Kal ka kaam aaj hi nipta lete hain, tension free!',
    'Dhyaan se dekho, main har step pe saath hoon.',
  ]),
  ipSafe: true,
});

/**
 * Look-alike directions users request, flagged so nobody ships them by
 * accident. Descriptive only — no names, logos or artwork from any
 * franchise — and every entry is ipSafe:false with its risk spelled out.
 */
export const FAN_TRIBUTE_LOOKS = Object.freeze(
  [
    {
      id: 'electric-mouse-tribute',
      label: 'Electric mouse tribute look',
      ipRisk: 'high',
      ipSafe: false,
      note: 'Yellow electric-mouse mascots read instantly as a famous franchise character. Do not ship; design an original creature instead.',
    },
    {
      id: 'plumber-hero-tribute',
      label: 'Plumber hero tribute look',
      ipRisk: 'high',
      ipSafe: false,
      note: 'Red cap plus overalls plus moustache is a protected game hero silhouette. Do not ship as a built-in look.',
    },
    {
      id: 'web-slinger-tribute',
      label: 'Web-slinger tribute look',
      ipRisk: 'high',
      ipSafe: false,
      note: 'Red-and-blue web-pattern suits belong to a comic franchise. A generic superhero palette still needs an original emblem and mask.',
    },
    {
      id: 'space-knight-tribute',
      label: 'Space knight tribute look',
      ipRisk: 'medium',
      ipSafe: false,
      note: 'Glowing energy swords and hooded robes evoke a film franchise; keep any space look clearly original in shape and colours.',
    },
    {
      id: 'gadget-cat-tribute',
      label: 'Gadget cat tribute look',
      ipRisk: 'high',
      ipSafe: false,
      note: 'A round blue robot cat with a belly pocket is a beloved anime character. Do not ship; a gadget companion needs its own species and silhouette.',
    },
    {
      id: 'ninja-heroes-tribute',
      label: 'Ninja heroes tribute look',
      ipRisk: 'medium',
      ipSafe: false,
      note: 'Colour-coded ninja headbands on animals echo existing teams; original animal ninjas need distinct gear, colours and names.',
    },
  ].map((look) => Object.freeze(look)),
);

// Agent/task state -> preferred expression, with fallbacks per state.
const STATE_EXPRESSIONS = Object.freeze({
  idle: ['neutral', 'happy'],
  queued: ['curious', 'neutral'],
  running: ['thinking', 'curious', 'neutral'],
  working: ['thinking', 'curious', 'neutral'],
  thinking: ['thinking', 'curious', 'neutral'],
  'waiting-approval': ['curious', 'worried', 'neutral'],
  waiting: ['curious', 'neutral'],
  done: ['celebrating', 'proud', 'happy', 'neutral'],
  success: ['celebrating', 'happy', 'neutral'],
  happy: ['happy', 'neutral'],
  excited: ['excited', 'happy', 'neutral'],
  failed: ['sad', 'worried', 'neutral'],
  error: ['worried', 'sad', 'neutral'],
  cancelled: ['neutral', 'sleepy'],
  sleepy: ['sleepy', 'neutral'],
  sleeping: ['sleepy', 'neutral'],
  surprised: ['surprised', 'curious', 'neutral'],
  proud: ['proud', 'happy', 'neutral'],
});

/**
 * Picks the expression for an agent/task state from the character's own
 * expression list, walking that state's fallback chain. Unknown states and
 * characters without the preferred expressions land on neutral, or on the
 * character's first expression when it has no neutral.
 */
export function expressionForState(state, character = SAMPLE_MASCOT) {
  const available =
    Array.isArray(character?.expressions) && character.expressions.length ? character.expressions : SAMPLE_MASCOT.expressions;
  const key = String(state ?? 'idle')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-');
  const chain = STATE_EXPRESSIONS[key] ?? ['neutral'];
  for (const candidate of chain) if (available.includes(candidate)) return candidate;
  if (available.includes('neutral')) return 'neutral';
  return available[0];
}

/** Deterministic idle line pick (seed = any integer, e.g. a minute counter). */
export function pickIdleLine(character = SAMPLE_MASCOT, seed = 0) {
  const lines = Array.isArray(character?.idleLines) && character.idleLines.length ? character.idleLines : SAMPLE_MASCOT.idleLines;
  const n = Number.isFinite(seed) ? Math.trunc(seed) : 0;
  return lines[((n % lines.length) + lines.length) % lines.length];
}
