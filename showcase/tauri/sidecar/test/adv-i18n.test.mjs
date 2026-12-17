// Advanced P1: i18n strings (en/hi/hinglish) plus the Piper TTS plan and wake phrase that speak them.
// Run: node test/adv-i18n.test.mjs (also auto-discovered by test/run.mjs)
import assert from 'node:assert/strict';
import { DEFAULT_LANG, isSupportedLang, LANGS, normalizeLang, STRINGS, t } from '../adv-i18n.mjs';
import {
  checkPiperAvailability,
  DEFAULT_PIPER_CONFIG,
  DEFAULT_WAKE_PHRASE,
  normalizePiperConfig,
  normalizeWakeConfig,
  speakPlan,
  validateWakePhrase,
} from '../adv-tts.mjs';

let n = 0;
const eq = (a, b, m) => {
  n++;
  assert.equal(a, b, m);
};
const deep = (a, b, m) => {
  n++;
  assert.deepEqual(a, b, m);
};
const ok = (v, m) => {
  n++;
  assert.ok(v, m);
};

// --- string table shape ---
deep([...LANGS], ['en', 'hi', 'hinglish']);
eq(DEFAULT_LANG, 'hinglish', "the owner's register is the default");
for (const lang of LANGS) {
  for (const key of ['greeting', 'reminderSet', 'budgetStop', 'approvalAsk', 'done', 'error']) {
    eq(typeof STRINGS[lang][key], 'string', `${lang}.${key} exists`);
    ok(STRINGS[lang][key].length > 3, `${lang}.${key} is a real line`);
  }
  eq(STRINGS[lang].reminder_set, STRINGS[lang].reminderSet, `${lang} snake_case alias`);
  eq(STRINGS[lang].budget_stop, STRINGS[lang].budgetStop);
  eq(STRINGS[lang].approval_ask, STRINGS[lang].approvalAsk);
}
ok(Object.isFrozen(STRINGS) && Object.isFrozen(STRINGS.hinglish), 'table is frozen');

// --- t(): interpolation, fallback, missing vars/keys ---
eq(t('hinglish', 'greeting', { name: 'Yash' }), 'Namaste Yash, main yahin hoon. Batao, kya karna hai?');
eq(t('en', 'reminderSet', { title: 'gym', time: '9 am' }), "Done, I'll remind you about gym at 9 am.");
eq(t('hi', 'done', { action: 'report bhej di' }), 'हो गया, report bhej di।');
ok(t('hi', 'greeting', { name: 'Yash' }).includes('नमस्ते'), 'Hindi is Devanagari');
ok(t('hinglish', 'budgetStop').includes('free budget khatm'), 'budget stop is Hinglish');
ok(t('hinglish', 'approvalAsk', { action: 'file delete' }).includes('Haan ya na bolo'));
ok(t('hinglish', 'error', { message: 'net gaya' }).includes('net gaya'));
eq(t('xx', 'done', { action: 'kaam' }), t('hinglish', 'done', { action: 'kaam' }), 'unknown lang → hinglish');
eq(t(null, 'done', { action: 'kaam' }), 'Ho gaya, kaam.');
eq(t('en', 'noSuchKey'), 'noSuchKey', 'missing key stays visible, never blank');
eq(t('en', 'greeting'), "Hi {name}, I'm here. What shall we do?", 'missing var stays as {name}');
eq(t('en', 'greeting', { name: null }), "Hi {name}, I'm here. What shall we do?");
eq(t('en', 'greeting', { name: 42 }), "Hi 42, I'm here. What shall we do?", 'vars are stringified');
eq(normalizeLang('hi-IN'), 'hi');
eq(normalizeLang('Hindi'), 'hi');
eq(normalizeLang('hi-Latn'), 'hinglish');
eq(normalizeLang('en-US'), 'en');
eq(normalizeLang(''), 'hinglish');
eq(isSupportedLang('hinglish'), true);
eq(isSupportedLang('fr'), false);

// --- Piper config + availability (fs injected, nothing real is touched) ---
deep({ ...DEFAULT_PIPER_CONFIG }, { enabled: false, binaryPath: 'piper', modelPath: '' });
deep(normalizePiperConfig({ enabled: true, binaryPath: ' /opt/piper ', modelPath: ' /v/hi.onnx ' }), {
  enabled: true,
  binaryPath: '/opt/piper',
  modelPath: '/v/hi.onnx',
});
deep(normalizePiperConfig(null), { enabled: false, binaryPath: 'piper', modelPath: '' });

const fakeFs = (paths) => ({ existsSync: (p) => paths.includes(p) });
let check = checkPiperAvailability(
  { enabled: true, binaryPath: '/opt/piper', modelPath: '/v/hi.onnx' },
  fakeFs(['/opt/piper', '/v/hi.onnx']),
);
eq(check.available, true);
deep(check.missing, []);
eq(check.binaryFound, true);
eq(check.modelFound, true);

check = checkPiperAvailability({ enabled: true, binaryPath: '/opt/piper', modelPath: '/v/hi.onnx' }, fakeFs([]));
eq(check.available, false);
deep(check.missing, ['binary', 'model']);
ok(check.message.includes('text me milega'), 'fallback reason is Hinglish');

check = checkPiperAvailability(DEFAULT_PIPER_CONFIG, fakeFs(['/v/hi.onnx']));
eq(check.available, false);
ok(check.missing.includes('disabled') && check.missing.includes('model'));
eq(check.binaryFound, null, 'bare "piper" on PATH cannot be disk-checked: unknown, not missing');

check = checkPiperAvailability({ enabled: true, binaryPath: 'piper', modelPath: '/v/hi.onnx' }, fakeFs(['/v/hi.onnx']));
eq(check.available, true, 'bare binary name + present model is usable');
check = checkPiperAvailability(fakeFs([])); // fs as the only argument → default config
eq(check.available, false);
check = checkPiperAvailability({ enabled: true, binaryPath: '/opt/piper', modelPath: '/v/hi.onnx' }, (p) => p.endsWith('.onnx')); // function form of fsLike
eq(check.available, false);
deep(check.missing, ['binary']);

// --- speakPlan ---
let plan = speakPlan(
  'Namaste, kaise ho?',
  { enabled: true, binaryPath: '/opt/piper', modelPath: '/v/hi.onnx' },
  fakeFs(['/opt/piper', '/v/hi.onnx']),
);
eq(plan.provider, 'piper');
eq(plan.text, 'Namaste, kaise ho?');
deep(plan.args, ['--model', '/v/hi.onnx', '--output_file', '-']);
eq(plan.message, null);

plan = speakPlan('Namaste', { enabled: true, binaryPath: '/opt/piper', modelPath: '/v/hi.onnx' }, fakeFs([]));
eq(plan.provider, 'fallback-text', 'not installed → text, never silence');
ok(plan.message.includes('Piper') && plan.message.includes('text me milega'));
eq(plan.text, 'Namaste', 'the words survive the fallback');

plan = speakPlan('Namaste'); // default config: Piper off
eq(plan.provider, 'fallback-text');
ok(plan.message.includes('on nahi hai'));
plan = speakPlan('   ');
eq(plan.provider, 'fallback-text');
eq(plan.text, '');
plan = speakPlan('Namaste', { enabled: true, binaryPath: 'piper', modelPath: '/v/hi.onnx' }); // no fs: trust config
eq(plan.provider, 'piper');

// --- wake phrase ---
eq(DEFAULT_WAKE_PHRASE, 'Suno Roamie');
deep(validateWakePhrase('Suno Roamie'), { ok: true, phrase: 'Suno Roamie' });
deep(validateWakePhrase('  suno   roamie '), { ok: true, phrase: 'Suno Roamie' }, 'normalised');
deep(validateWakePhrase('Hey Jarvis'), { ok: true, phrase: 'Hey Jarvis' });
deep(validateWakePhrase('Roamie'), { ok: true, phrase: 'Roamie' }, 'a lone name is fine');
deep(validateWakePhrase('सुनो रोमी'), { ok: true, phrase: 'सुनो रोमी' }, 'Devanagari phrase is fine');
for (const bad of ['', '   ', 'suno', 'hello', 'okay', 'hey suno', 'Suno Roamie 2', 'Suno!', 'a b c d e', 'S Roamie']) {
  const r = validateWakePhrase(bad);
  eq(r.ok, false, `${JSON.stringify(bad)} is refused`);
  ok(r.why.length > 10, 'with a Hinglish reason');
}
deep(normalizeWakeConfig({ phrase: 'suno dost' }), { enabled: true, phrase: 'Suno Dost' });
deep(normalizeWakeConfig({ phrase: 'hello' }), { enabled: true, phrase: 'Suno Roamie' }, 'bad saved phrase → default');
deep(normalizeWakeConfig({ enabled: false }), { enabled: false, phrase: 'Suno Roamie' });

console.log(`adv-i18n tests: passed (${n} checks)`);
