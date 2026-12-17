// SPDX-License-Identifier: AGPL-3.0-only
// P6 character: config validation, original sample mascot, IP-flagged
// tribute looks, state -> expression mapping. Run: node test/adv-character.test.mjs
import assert from 'node:assert/strict';
import {
  assertCharacter,
  expressionForState,
  FAN_TRIBUTE_LOOKS,
  KNOWN_EXPRESSIONS,
  pickIdleLine,
  SAMPLE_MASCOT,
  validateCharacter,
} from '../adv-character.mjs';

let checks = 0;
const eq = (a, b, m) => {
  checks += 1;
  assert.equal(a, b, m);
};
const deep = (a, b, m) => {
  checks += 1;
  assert.deepEqual(a, b, m);
};
const ok = (v, m) => {
  checks += 1;
  assert.ok(v, m);
};
const throws = (fn, re, m) => {
  checks += 1;
  assert.throws(fn, re, m);
};

const good = () => ({
  name: 'Tinku Tara',
  colours: { primary: '#7C5CFF', accent: '#FFD166' },
  expressions: ['neutral', 'happy', 'thinking'],
  idleLines: ['Chalo dost, kuch accha karte hain!', 'Thoda ruk jao, main soch raha hoon.'],
  ipSafe: true,
});

// --- happy path + normalisation ---
{
  const { ok: valid, errors, warnings, character } = validateCharacter(good());
  eq(valid, true, 'valid config passes');
  deep(errors, []);
  deep(warnings, [], 'clean config has no warnings');
  eq(character.name, 'Tinku Tara');
  deep(character.colours, { primary: '#7C5CFF', accent: '#FFD166' });
  eq(character.ipSafe, true);
}
{
  const cfg = good();
  cfg.name = '  Tinku Tara  ';
  cfg.colours = { primary: '#abc', accent: '#ffd166' };
  cfg.expressions = ['neutral', 'happy', 'happy'];
  const { ok: valid, warnings, character } = validateCharacter(cfg);
  eq(valid, true);
  eq(character.name, 'Tinku Tara', 'name trimmed');
  eq(character.colours.primary, '#AABBCC', 'short hex expanded + uppercased');
  eq(character.colours.accent, '#FFD166');
  deep(character.expressions, ['neutral', 'happy'], 'duplicate expressions removed');
  ok(
    warnings.some((w) => w.includes('duplicate')),
    'dedupe is warned about',
  );
}
{
  const cfg = good();
  cfg.colors = cfg.colours;
  delete cfg.colours;
  const { ok: valid, character } = validateCharacter(cfg);
  eq(valid, true, 'US spelling colors accepted');
  deep(character.colours, { primary: '#7C5CFF', accent: '#FFD166' }, 'normalised to colours');
}

// --- every schema rule rejects ---
const bad = (mutate, pattern, label) => {
  const cfg = good();
  mutate(cfg);
  const { ok: valid, errors, character } = validateCharacter(cfg);
  eq(valid, false, label);
  eq(character, null, `${label}: no character returned`);
  ok(
    errors.some((e) => pattern.test(e)),
    `${label}: error mentions it (${errors.join('; ')})`,
  );
};
bad(
  (c) => {
    c.name = '';
  },
  /name/,
  'empty name',
);
bad(
  (c) => {
    c.name = 42;
  },
  /name/,
  'non-string name',
);
bad(
  (c) => {
    c.name = 'x'.repeat(41);
  },
  /40/,
  'overlong name',
);
bad(
  (c) => {
    delete c.colours;
  },
  /colours/,
  'missing colours',
);
bad(
  (c) => {
    c.colours.primary = 'orange';
  },
  /colours\.primary/,
  'named colour rejected',
);
bad(
  (c) => {
    c.colours.accent = '#12345';
  },
  /colours\.accent/,
  'bad hex length rejected',
);
bad(
  (c) => {
    delete c.colours.accent;
  },
  /colours\.accent/,
  'missing accent',
);
bad(
  (c) => {
    c.expressions = [];
  },
  /expressions/,
  'empty expressions',
);
bad(
  (c) => {
    c.expressions = 'happy';
  },
  /expressions/,
  'expressions must be array',
);
bad(
  (c) => {
    c.expressions = ['Happy Face'];
  },
  /slug/,
  'expression must be slug',
);
bad(
  (c) => {
    c.idleLines = [];
  },
  /idleLines/,
  'empty idleLines',
);
bad(
  (c) => {
    c.idleLines = ['theek hai', '  '];
  },
  /idle line/,
  'blank idle line',
);
bad(
  (c) => {
    c.idleLines = ['bahut '.repeat(30)];
  },
  /140/,
  'overlong idle line',
);
bad(
  (c) => {
    delete c.ipSafe;
  },
  /ipSafe/,
  'ipSafe is required',
);
bad(
  (c) => {
    c.ipSafe = 'yes';
  },
  /ipSafe/,
  'ipSafe must be boolean',
);
eq(validateCharacter(null).ok, false, 'null config');
eq(validateCharacter('Chotu').ok, false, 'string config');
eq(validateCharacter([]).ok, false, 'array config');
// multiple problems are all reported at once
{
  const { errors } = validateCharacter({});
  ok(errors.length >= 4, `empty config reports every field (${errors.length} errors)`);
}
// assertCharacter
eq(assertCharacter(good()).name, 'Tinku Tara');
throws(() => assertCharacter({}), /invalid character config:.*name/, 'assert throws with details');

// --- warnings, not errors ---
{
  const cfg = good();
  cfg.ipSafe = false;
  const { ok: valid, warnings } = validateCharacter(cfg);
  eq(valid, true, 'ipSafe:false is valid data');
  ok(
    warnings.some((w) => w.includes('must not ship')),
    'but warned as unshippable',
  );
}
{
  const cfg = good();
  cfg.expressions = ['happy', 'star-eyes'];
  const { ok: valid, warnings } = validateCharacter(cfg);
  eq(valid, true, 'custom expression allowed');
  ok(
    warnings.some((w) => w.includes('star-eyes')),
    'unknown expression warned',
  );
  ok(
    warnings.some((w) => w.includes('neutral')),
    'missing neutral warned',
  );
}
{
  const cfg = good();
  cfg.idleLines = ['Hello there, nice day.'];
  const { ok: valid, warnings } = validateCharacter(cfg);
  eq(valid, true);
  ok(
    warnings.some((w) => w.includes('Hinglish')),
    'non-Hinglish idle lines warned',
  );
}
{
  const cfg = good();
  cfg.colours.accent = cfg.colours.primary;
  ok(
    validateCharacter(cfg).warnings.some((w) => w.includes('identical')),
    'identical colours warned',
  );
}

// --- IP guard on franchise names ---
{
  const cfg = good();
  cfg.name = 'Pikachu';
  const { ok: valid, errors } = validateCharacter(cfg);
  eq(valid, false, 'franchise name cannot claim ipSafe');
  ok(
    errors.some((e) => e.includes('franchise')),
    'error explains why',
  );
  cfg.ipSafe = false;
  const res = validateCharacter(cfg);
  eq(res.ok, true, 'franchise name with ipSafe:false is representable');
  ok(
    res.warnings.some((w) => w.includes('franchise')),
    'and warned',
  );
}

// --- SAMPLE_MASCOT: original preset, passes its own schema ---
{
  const { ok: valid, errors, warnings } = validateCharacter(SAMPLE_MASCOT);
  eq(valid, true, `sample mascot validates (${errors.join('; ')})`);
  deep(warnings, [], 'sample mascot has no warnings');
  eq(SAMPLE_MASCOT.name, 'Chotu Comet');
  eq(SAMPLE_MASCOT.ipSafe, true, 'sample is declared ipSafe');
  ok(SAMPLE_MASCOT.idleLines.length >= 3, 'several idle lines');
  ok(
    SAMPLE_MASCOT.idleLines.every((l) => typeof l === 'string' && l.length <= 140),
    'idle lines within limits',
  );
  for (const e of KNOWN_EXPRESSIONS) ok(SAMPLE_MASCOT.expressions.includes(e), `sample can show ${e}`);
  ok(Object.isFrozen(SAMPLE_MASCOT), 'sample preset is frozen');
}

// --- FAN_TRIBUTE_LOOKS: everything flagged, nothing shippable ---
ok(FAN_TRIBUTE_LOOKS.length >= 4, 'tribute list is populated');
for (const look of FAN_TRIBUTE_LOOKS) {
  eq(look.ipSafe, false, `${look.id} is ipSafe:false`);
  ok(['high', 'medium'].includes(look.ipRisk), `${look.id} has an ipRisk flag`);
  ok(typeof look.note === 'string' && look.note.length > 30, `${look.id} explains the risk`);
  ok(typeof look.id === 'string' && typeof look.label === 'string', `${look.id} is labelled`);
}
eq(new Set(FAN_TRIBUTE_LOOKS.map((l) => l.id)).size, FAN_TRIBUTE_LOOKS.length, 'tribute ids unique');
ok(Object.isFrozen(FAN_TRIBUTE_LOOKS), 'tribute list is frozen');

// --- expressionForState ---
eq(expressionForState('idle'), 'neutral');
eq(expressionForState('running'), 'thinking');
eq(expressionForState('waiting-approval'), 'curious');
eq(expressionForState('done'), 'celebrating');
eq(expressionForState('failed'), 'sad');
eq(expressionForState('cancelled'), 'neutral');
eq(expressionForState('queued'), 'curious');
eq(expressionForState('WAITING_APPROVAL'), 'curious', 'state name normalised');
eq(expressionForState('some-unknown-state'), 'neutral', 'unknown state falls back to neutral');
eq(expressionForState(undefined), 'neutral', 'missing state is idle');
// respects the character's own expression list, walking fallbacks
const limited = { ...good(), expressions: ['neutral', 'happy'] };
eq(expressionForState('done', limited), 'happy', 'celebrating/proud unavailable -> happy');
eq(expressionForState('running', limited), 'neutral', 'thinking/curious unavailable -> neutral');
const noNeutral = { ...good(), expressions: ['happy', 'sleepy'] };
eq(expressionForState('failed', noNeutral), 'happy', 'no neutral -> first expression');
eq(expressionForState('sleeping', noNeutral), 'sleepy');

// --- pickIdleLine ---
eq(pickIdleLine(SAMPLE_MASCOT, 0), SAMPLE_MASCOT.idleLines[0]);
eq(pickIdleLine(SAMPLE_MASCOT, SAMPLE_MASCOT.idleLines.length), SAMPLE_MASCOT.idleLines[0], 'seed wraps');
eq(pickIdleLine(SAMPLE_MASCOT, -1), SAMPLE_MASCOT.idleLines.at(-1), 'negative seed wraps');
ok(SAMPLE_MASCOT.idleLines.includes(pickIdleLine()), 'defaults to sample mascot');

console.log(`adv-character: ${checks} checks passed`);
