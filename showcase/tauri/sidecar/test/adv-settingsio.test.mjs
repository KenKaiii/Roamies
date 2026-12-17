// P10 settings export/import (secret stripping, merge, validation) + Windows plans.
// Run: node test/adv-settingsio.test.mjs
import assert from 'node:assert/strict';
import {
  exportSettings,
  exportSettingsJson,
  importSettings,
  isSecretKey,
  SETTINGS_EXPORT_VERSION,
  stripSecrets,
} from '../adv-settingsio.mjs';
import { CODE_SIGNING_STEPS, liteBudget, VOICE_MODEL_SIZE_MB, voiceModelPlan, windowsBuildSteps } from '../adv-windows.mjs';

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

// --- isSecretKey -------------------------------------------------------------
for (const k of [
  'apiKey',
  'api_key',
  'API-KEY',
  'xApiKey',
  'token',
  'accessToken',
  'refresh_token',
  'password',
  'passwd',
  'clientSecret',
  'mySecretValue',
  'privateKey',
  'credentials',
  'auth',
  'cookie',
  'sessionId',
]) {
  eq(isSecretKey(k), true, `${k} is secret`);
}
for (const k of ['author', 'theme', 'language', 'volume', 'channel', 'enabled', 'username', 'monkey']) {
  eq(isSecretKey(k), false, `${k} is not secret`);
}

// --- stripSecrets: recursive, arrays, no mutation ----------------------------
const settings = {
  theme: 'dark',
  language: 'hi',
  volume: 0.8,
  provider: { name: 'example', apiKey: 'SHOULD-NOT-EXPORT', nested: { token: 'x', model: 'm1' } },
  accounts: [
    { id: 1, password: 'p' },
    { id: 2, label: 'work' },
  ],
  phoneBridge: { enabled: false, channel: 'telegram', botToken: 't' },
};
const stripped = stripSecrets(settings);
eq(stripped.theme, 'dark');
eq(stripped.provider.name, 'example');
eq('apiKey' in stripped.provider, false);
eq('token' in stripped.provider.nested, false);
eq(stripped.provider.nested.model, 'm1');
eq('password' in stripped.accounts[0], false);
eq(stripped.accounts[1].label, 'work');
eq('botToken' in stripped.phoneBridge, false);
eq(settings.provider.apiKey, 'SHOULD-NOT-EXPORT', 'input not mutated');
eq(JSON.stringify(stripped).includes('SHOULD-NOT-EXPORT'), false, 'no secret value anywhere');
throws(() => stripSecrets('nope'), /expects a settings object/);
const circular = { a: {} };
circular.a.self = circular;
throws(() => stripSecrets(circular), /circular/);
deep(stripSecrets({ fn: () => 1, keep: 2, when: new Date(0) }), { keep: 2 }, 'non-JSON values dropped');
deep(stripSecrets({ bad: NaN, keep: 1 }), { bad: null, keep: 1 }, 'NaN becomes null');

// --- exportSettings envelope ---------------------------------------------------
const exp = exportSettings(settings, { now: Date.UTC(2026, 11, 17) });
eq(exp.version, SETTINGS_EXPORT_VERSION);
eq(exp.exportedAt, '2026-12-17T00:00:00.000Z');
eq('apiKey' in exp.settings.provider, false);
throws(() => exportSettings(null), /expects a settings object/);
throws(() => exportSettings([1, 2]), /expects a settings object/);
match(exportSettingsJson({ theme: 'dark' }), /"theme": "dark"/);

// --- importSettings: merge, preserve current secrets, strip imported secrets --
const current = {
  theme: 'light',
  language: 'en',
  volume: 0.5,
  provider: { name: 'old', apiKey: 'ON-MACHINE-SECRET', model: 'm0' },
  ui: { sidebar: true, density: 'cozy' },
};
const merged = importSettings(exportSettingsJson(settings), current);
eq(merged.theme, 'dark', 'imported scalar wins');
eq(merged.language, 'hi');
eq(merged.provider.name, 'example');
eq(merged.provider.apiKey, 'ON-MACHINE-SECRET', 'current secret preserved, import had none to give');
eq(merged.provider.nested.model, 'm1', 'deep merge adds new nested keys');
eq(merged.ui.sidebar, true, 'untouched current keys survive');
eq(current.theme, 'light', 'current not mutated');

// An import that tries to plant secrets: stripped, current secret still wins.
const planted = importSettings({ provider: { apiKey: 'PLANTED', model: 'm9' }, token: 'PLANTED' }, current);
eq(planted.provider.apiKey, 'ON-MACHINE-SECRET');
eq(planted.provider.model, 'm9');
eq('token' in planted, false);
eq(JSON.stringify(planted).includes('PLANTED'), false);

// Bare object, envelope object, and JSON string all accepted.
eq(importSettings({ theme: 'dark' }, current).theme, 'dark');
eq(importSettings(exp, current).theme, 'dark');
eq(importSettings('{"theme":"dark"}', current).theme, 'dark');
// Arrays replace, they do not merge element-wise.
deep(importSettings({ list: [3] }, { list: [1, 2] }).list, [3]);
// Prototype pollution attempts are dropped.
const polluted = importSettings('{"__proto__":{"polluted":true},"theme":"dark"}', {});
eq({}.polluted, undefined, 'no prototype pollution');
eq(polluted.theme, 'dark');

// --- importSettings validation -------------------------------------------------
throws(() => importSettings('not json', current), /not valid JSON/);
throws(() => importSettings('[1,2]', current), /must be a JSON object/);
throws(() => importSettings('42', current), /must be a JSON object/);
throws(() => importSettings({ version: 99, settings: {} }, current), /unsupported settings export version 99/);
throws(() => importSettings({ volume: 2 }, current), /volume must be a number between 0 and 1/);
throws(() => importSettings({ channel: 'sms' }, current), /channel must be/);
throws(() => importSettings({ phoneBridge: { channel: 'sms' } }, current), /phoneBridge\.channel must be/);
throws(() => importSettings({ enabled: 'yes' }, current), /enabled must be true or false/);
throws(() => importSettings({}, null), /current settings must be an object/);
eq(
  importSettings({ futureKey: { anything: [1, { two: 2 }] } }, current).futureKey.anything[1].two,
  2,
  'unknown keys pass through for forward compatibility',
);
eq(
  importSettings({ settings: { theme: 'dark' } }, current).settings.theme,
  'dark',
  'bare object with a settings key (no version) is not treated as an envelope',
);

// --- P10 Windows: voice model plan ---------------------------------------------
eq(VOICE_MODEL_SIZE_MB, 670);
let plan = voiceModelPlan({ voiceEnabled: false, alreadyDownloaded: false, diskFreeMB: 5000 });
eq(plan.action, 'skip');
eq(plan.downloadMB, 0);
eq(plan.optional, true);
plan = voiceModelPlan({ voiceEnabled: true, alreadyDownloaded: true, diskFreeMB: 10 });
eq(plan.action, 'use-existing', 'already downloaded wins even on a full disk');
eq(plan.downloadMB, 0);
plan = voiceModelPlan({ voiceEnabled: true, alreadyDownloaded: false, diskFreeMB: 5000 });
eq(plan.action, 'prompt-download', '670 MB is never downloaded without asking');
eq(plan.downloadMB, 670);
eq(plan.lowSpace, false);
match(plan.message, /670 MB/);
plan = voiceModelPlan({ voiceEnabled: true, diskFreeMB: 300 });
eq(plan.action, 'insufficient-disk');
eq(plan.shortByMB, 370);
match(plan.message, /bina model ke bhi app chalega/);
plan = voiceModelPlan({ voiceEnabled: true, diskFreeMB: 690 });
eq(plan.action, 'prompt-download');
eq(plan.lowSpace, true, 'fits, but under headroom');
plan = voiceModelPlan({ voiceEnabled: true, diskFreeMB: null });
eq(plan.action, 'prompt-download');
eq(plan.diskChecked, false, 'unknown disk is stated, not guessed');
eq(voiceModelPlan().action, 'skip', 'defaults: voice off, nothing downloads');
throws(() => voiceModelPlan({ voiceEnabled: true, diskFreeMB: -1 }), /non-negative/);

// --- P10 Windows: lite budget ----------------------------------------------------
let budget = liteBudget({ ramGB: 4, cpuCores: 8 });
eq(budget.mode, 'lite', 'low RAM forces lite even with many cores');
eq(budget.display.label, 'Lite');
ok(budget.display.badge);
ok(budget.display.description);
eq(budget.limits.historyTokens, 12_000);
eq(budget.limits.maxParallelAgents, 1);
eq(liteBudget({ ramGB: 32, cpuCores: 2 }).mode, 'lite', 'few cores force lite');
eq(liteBudget({ ramGB: 8, cpuCores: 4 }).mode, 'balanced');
eq(liteBudget({ ramGB: 16, cpuCores: 4 }).mode, 'balanced', 'core-bound stays balanced');
eq(liteBudget({ ramGB: 16, cpuCores: 8 }).mode, 'full');
eq(liteBudget({ ramGB: 64, cpuCores: 16 }).limits.maxTurns, 24);
budget = liteBudget({});
eq(budget.mode, 'lite', 'unknown hardware falls back to safe lite');
eq(budget.unknownHardware, true);
match(budget.reason, /safe Lite/);
eq(liteBudget({ ramGB: 12 }).mode, 'balanced', 'RAM alone is enough to decide');
eq(liteBudget({ cpuCores: 8 }).mode, 'full', 'cores alone are enough to decide');

// --- P10 Windows: signing + build checklists (honest about cost/SmartScreen) ----
ok(Array.isArray(CODE_SIGNING_STEPS) && CODE_SIGNING_STEPS.length >= 6);
const signingText = CODE_SIGNING_STEPS.map((s) => `${s.title} ${s.detail}`).join('\n');
match(signingText, /paid/i, 'states a paid certificate is needed');
match(signingText, /SmartScreen/, 'states the SmartScreen reality');
match(signingText, /[Ss]elf-signed/, 'warns self-signed does not help the public');
match(signingText, /timestamp/i);
match(signingText, /secrets/i, 'cert material belongs in CI secrets');
ok(
  CODE_SIGNING_STEPS.every((s) => s.id && s.title && s.detail),
  'every step is complete',
);
eq(new Set(CODE_SIGNING_STEPS.map((s) => s.id)).size, CODE_SIGNING_STEPS.length, 'step ids unique');

const build = windowsBuildSteps();
ok(build.length >= 6);
const buildText = build.map((s) => `${s.title} ${s.detail}`).join('\n');
match(buildText, /npm test/, 'tests before build');
match(buildText, /670 MB optional/, 'voice model stays out of the installer');
match(buildText, /sign/i);
match(buildText, /draft/i, 'draft release, owner publishes');
ok(
  build.every((s) => s.id && s.title && s.detail),
  'every build step is complete',
);
deep(windowsBuildSteps(), build, 'pure data, same every call');

console.log(`adv-settingsio (+windows) ok (${n} assertions)`);
