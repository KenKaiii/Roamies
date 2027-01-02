// Routine presets: shape, disabled-by-default, validation, presetToJob.
// Run: node test/adv-presets.test.mjs
import assert from 'node:assert/strict';
import { getPreset, listPresets, presetToJob, ROUTINE_PRESETS, validatePreset } from '../adv-presets.mjs';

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

// --- The four required presets exist -----------------------------------------
eq(ROUTINE_PRESETS.length, 4);
deep(
  ROUTINE_PRESETS.map((p) => p.id),
  ['youtube-upload-checklist', 'job-hunt-followup', 'paper-trading-journal', 'mca-study-deadlines'],
);
eq(new Set(ROUTINE_PRESETS.map((p) => p.id)).size, 4, 'ids unique');

// --- Every preset: complete shape, disabled, valid ----------------------------
for (const p of ROUTINE_PRESETS) {
  eq(p.enabled, false, `${p.id} ships disabled`);
  ok(p.title.trim(), `${p.id} has a title`);
  ok(p.scheduleHint.trim(), `${p.id} has a schedule hint`);
  eq(p.cron.trim().split(/\s+/).length, 5, `${p.id} cron is 5-field`);
  ok(Array.isArray(p.steps) && p.steps.length >= 4, `${p.id} has real steps`);
  ok(
    p.steps.every((s) => typeof s === 'string' && s.trim()),
    `${p.id} steps are non-empty strings`,
  );
  const v = validatePreset(p);
  eq(v.ok, true, `${p.id} validates: ${v.errors.join('; ')}`);
  deep(v.errors, []);
}

// --- Guardrails are written into the steps ------------------------------------
const text = (id) => getPreset(id).steps.join('\n');
match(text('youtube-upload-checklist'), /sahi channel/, 'channel check before upload');
match(text('youtube-upload-checklist'), /AI disclosure/);
match(text('youtube-upload-checklist'), /"upload karo"/, 'upload needs its own explicit word');
match(text('job-hunt-followup'), /approval/, 'no send without approval');
match(text('job-hunt-followup'), /exact/, 'exact marks, never rounded');
match(text('job-hunt-followup'), /fraud/, 'job fees are fraud');
match(text('paper-trading-journal'), /PAPER TRADING ONLY/, 'paper only, in caps, first step');
match(text('paper-trading-journal'), /Asli paisa, asli order.*kabhi nahi/, 'no real orders, ever');
match(text('paper-trading-journal'), /NO TRADE/, 'no-trade is a valid result');
match(text('paper-trading-journal'), /[Cc]harges/, 'P&L is after charges');
match(text('mca-study-deadlines'), /deadline/i);
match(text('mca-study-deadlines'), /bina approval/, 'nothing sent to college without approval');
// No preset smuggles personal identifiers or secrets.
const all = JSON.stringify(ROUTINE_PRESETS);
eq(/@gmail|password|api[_-]?key|token\s*[:=]/i.test(all), false, 'no personal ids or secrets in presets');

// --- listPresets / getPreset return copies ------------------------------------
const list = listPresets();
eq(list.length, 4);
list[0].steps.push('mutated');
list[0].enabled = true;
eq(ROUTINE_PRESETS[0].enabled, false, 'mutating a copy does not enable the original');
ok(!ROUTINE_PRESETS[0].steps.includes('mutated'), 'steps copied, not shared');
eq(getPreset('paper-trading-journal').title, 'Paper trading journal');
eq(getPreset('no-such-preset'), null);
eq(getPreset(undefined), null);

// --- presetToJob shape ----------------------------------------------------------
for (const p of ROUTINE_PRESETS) {
  const job = presetToJob(p);
  deep(Object.keys(job).sort(), ['enabled', 'name', 'prompt', 'schedule'], `${p.id} job shape`);
  eq(job.name, p.title);
  eq(job.schedule, p.cron);
  eq(job.enabled, false, `${p.id} job starts disabled`);
  match(job.prompt, /Steps:/);
  match(job.prompt, /1\. /, 'steps are numbered');
  match(job.prompt, /Guardrail:/, 'standing guardrail appended');
  ok(job.prompt.includes(p.steps[0]), 'first step carried into the prompt');
}
// An explicitly enabled preset produces an enabled job (user's choice, not ours).
eq(presetToJob({ ...getPreset('mca-study-deadlines'), enabled: true }).enabled, true);
// Missing enabled defaults to disabled.
const noEnabled = { ...getPreset('mca-study-deadlines') };
delete noEnabled.enabled;
eq(presetToJob(noEnabled).enabled, false);

// --- validatePreset rejects bad shapes, collects errors, never throws ---------
eq(validatePreset(null).ok, false);
eq(validatePreset('nope').ok, false);
eq(validatePreset({}).ok, false);
ok(validatePreset({}).errors.length >= 4, 'all problems reported at once');
const base = getPreset('job-hunt-followup');
eq(validatePreset({ ...base, id: 'Bad Id!' }).ok, false, 'id must be a slug');
eq(validatePreset({ ...base, title: '  ' }).ok, false);
eq(validatePreset({ ...base, scheduleHint: '' }).ok, false);
eq(validatePreset({ ...base, cron: '0 10 * *' }).ok, false, 'cron needs 5 fields');
eq(validatePreset({ ...base, cron: '0 25 * * *' }).ok, false, 'hour out of range');
eq(validatePreset({ ...base, cron: '99 10 * * *' }).ok, false, 'minute out of range');
eq(validatePreset({ ...base, cron: 'every day' }).ok, false);
eq(validatePreset({ ...base, steps: [] }).ok, false, 'steps cannot be empty');
eq(validatePreset({ ...base, steps: ['ok', ''] }).ok, false, 'blank step rejected');
eq(validatePreset({ ...base, steps: 'do it' }).ok, false);
eq(validatePreset({ ...base, enabled: 'yes' }).ok, false, 'enabled must be boolean');
eq(validatePreset({ ...base, cron: '*/15 9-17 * * 1,3,5' }).ok, true, 'steps/ranges/lists are valid cron');
throws(() => presetToJob({ ...base, cron: 'nope' }), /Invalid preset/);
throws(() => presetToJob(null), /Invalid preset/);

console.log(`adv-presets ok (${n} assertions)`);
