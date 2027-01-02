// Advanced P2: free-tier routing, the hard daily Budget, and Lite fallback decisions.
// Run: node test/adv-router.test.mjs (also auto-discovered by test/run.mjs)
import assert from 'node:assert/strict';
import { Budget, createBudget, FREE_PRESETS, liteFallbackDecision, routeTask, TASK_REQUIREMENTS } from '../adv-router.mjs';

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

// --- presets: free only, placeholders, capabilities ---
deep(
  FREE_PRESETS.map((p) => p.id),
  ['gemini-free', 'groq-free', 'openrouter-free', 'ollama-local'],
);
for (const p of FREE_PRESETS) {
  eq(p.cost, 0, `${p.id} costs nothing (free tiers only)`);
  ok(/^https?:\/\//.test(p.baseUrl), `${p.id} has a baseUrl`);
  ok(typeof p.model === 'string' && p.model.length > 0, `${p.id} has a model placeholder`);
  eq(typeof p.capabilities.vision, 'boolean');
  eq(typeof p.capabilities.tools, 'boolean');
  ok(p.capabilities.context >= 8_000, `${p.id} context is usable`);
}
eq(FREE_PRESETS.find((p) => p.id === 'ollama-local').local, true);
ok(Object.isFrozen(FREE_PRESETS) && Object.isFrozen(FREE_PRESETS[0].capabilities), 'presets are frozen');
eq(TASK_REQUIREMENTS.screen.vision, true, 'screen work must see');
eq(TASK_REQUIREMENTS.code.tools, true, 'code work must call tools');

// --- routeTask online: cheapest capable, task preference breaks free ties ---
let d = routeTask({ task: 'chat', online: true });
eq(d.allowed, true);
eq(d.presetId, 'groq-free', 'chat → fast free text model');
eq(d.mode, 'full');
eq(d.preset.cost, 0);
ok(d.reason.includes('free'));

d = routeTask({ task: 'screen', online: true });
eq(d.presetId, 'gemini-free', 'screen → a vision model');
eq(d.preset.capabilities.vision, true);

d = routeTask({ task: 'code', online: true });
eq(d.preset.capabilities.tools, true);
eq(d.presetId, 'groq-free');

d = routeTask({ task: 'reminder', online: true });
eq(d.presetId, 'ollama-local', 'reminders never needed the cloud');
eq(d.mode, 'lite');

d = routeTask({ task: 'nonsense', online: true });
eq(d.task, 'chat', 'unknown task falls back to chat');
eq(d.allowed, true);

// cheapest wins even when a pricier preset is listed first / preferred
const custom = [
  {
    id: 'pricey',
    provider: 'x',
    baseUrl: 'https://x.example/v1',
    model: 'big',
    cost: 5,
    capabilities: { vision: true, tools: true, context: 200_000 },
  },
  {
    id: 'cheap',
    provider: 'y',
    baseUrl: 'https://y.example/v1',
    model: 'small',
    cost: 1,
    capabilities: { vision: true, tools: true, context: 64_000 },
  },
  {
    id: 'blind',
    provider: 'z',
    baseUrl: 'https://z.example/v1',
    model: 'text',
    cost: 0,
    capabilities: { vision: false, tools: true, context: 64_000 },
  },
];
eq(
  routeTask({ task: 'screen', online: true, presets: custom }).presetId,
  'cheap',
  'cheapest capable wins; the free but blind preset cannot do screen work',
);
eq(routeTask({ task: 'chat', online: true, presets: custom }).presetId, 'blind', 'chat can use the free one');
eq(
  routeTask({ task: 'chat', online: true, presets: custom.map((p) => ({ ...p, enabled: false })) }).allowed,
  false,
  'disabled presets are skipped',
);
d = routeTask({ task: 'screen', online: true, presets: [custom[2]] });
eq(d.allowed, false);
eq(d.preset, null);
ok(d.reason.includes('free model'), 'blocked reason is Hinglish and refuses paid substitution');

// --- offline / budget spent → local Lite or blocked ---
d = routeTask({ task: 'chat', online: false });
eq(d.presetId, 'ollama-local', 'offline chat → Ollama');
eq(d.mode, 'lite');
eq(d.allowed, true);
ok(d.reason.includes('Net nahi hai'));

d = routeTask({ task: 'screen', online: false });
eq(d.allowed, false, 'local model cannot see the screen');
eq(d.mode, 'blocked');
ok(d.reason.includes('screen nahi dekh sakta'));

d = routeTask({ task: 'code', online: false });
eq(d.allowed, false, 'local preset has no tools, so code work blocks honestly');

const spent = new Budget({ dailyTokenLimit: 100, dailyRequestLimit: 2 });
spent.recordUsage({ tokens: 100, requests: 1 });
d = routeTask({ task: 'chat', online: true, budget: spent });
eq(d.presetId, 'ollama-local', 'budget spent → local Lite, not a paid model');
eq(d.mode, 'lite');
ok(d.reason.includes('budget khatm'));

d = routeTask({ task: 'chat', online: true, budgetExceeded: true });
eq(d.presetId, 'ollama-local');
d = routeTask({ task: 'chat', online: false, presets: FREE_PRESETS.filter((p) => !p.local) });
eq(d.allowed, false, 'offline with no local preset blocks');
ok(d.reason.includes('local model bhi set nahi hai'));

// --- liteFallbackDecision ---
deep(liteFallbackDecision({ online: true, budgetExceeded: false, hasLocal: true }).mode, 'full');
eq(liteFallbackDecision({ online: true, budgetExceeded: false, hasLocal: false }).useLite, false);
let f = liteFallbackDecision({ online: false, budgetExceeded: false, hasLocal: true });
eq(f.useLite, true);
eq(f.mode, 'lite');
eq(f.allowed, true);
f = liteFallbackDecision({ online: true, budgetExceeded: true, hasLocal: true });
eq(f.useLite, true);
ok(f.reason.includes('budget khatm'));
f = liteFallbackDecision({ online: false, budgetExceeded: false, hasLocal: false });
eq(f.allowed, false);
eq(f.mode, 'blocked');
ok(f.reason.includes('Net nahi hai'));
f = liteFallbackDecision({ online: true, budgetExceeded: true, hasLocal: false });
eq(f.allowed, false);
ok(f.reason.includes('ruk raha hoon'));
f = liteFallbackDecision({ online: true, hasLocal: true, budget: spent });
eq(f.useLite, true, 'a Budget instance can stand in for budgetExceeded');

// --- Budget: record, hard stop, remaining, date reset ---
let clock = new Date(2026, 11, 17, 9, 0);
const b = new Budget({ dailyTokenLimit: 1_000, dailyRequestLimit: 3, now: () => clock });
eq(b.canSpend(), true);
eq(b.decision().allowed, true);
ok(b.decision().reason.includes('Budget ke andar'));
deep(b.remaining(), { tokens: 1_000, requests: 3 });

b.recordUsage({ tokens: 400, requests: 1 });
deep(b.remaining(), { tokens: 600, requests: 2 });
eq(b.canSpend({ tokens: 600, requests: 1 }), true, 'exactly at the limit is allowed');
eq(b.canSpend({ tokens: 601, requests: 1 }), false, 'one token over is a hard stop');
let dec = b.decision({ tokens: 601 });
eq(dec.allowed, false);
ok(dec.reason.includes('token budget khatm'), 'token stop reason is Hinglish');
eq(dec.tokensLeft, 600);

b.recordUsage(600); // number form: tokens, one request
eq(b.snapshot().tokensUsed, 1_000);
eq(b.snapshot().requestsUsed, 2);
eq(b.exceeded, true);
eq(b.canSpend({ tokens: 1, requests: 1 }), false);
eq(b.check({ tokens: 0, requests: 1 }).allowed, true, 'a zero-token request still fits the request limit');

b.recordUsage({ tokens: 0, requests: 1 });
eq(b.snapshot().requestsUsed, 3);
dec = b.decision({ tokens: 0, requests: 1 });
eq(dec.allowed, false);
ok(dec.reason.includes('request limit khatm'), 'request stop reason is Hinglish');
eq(dec.requestsLeft, 0);

b.recordUsage({ tokens: -50, requests: Number.NaN }); // junk usage never refunds or corrupts
eq(b.snapshot().tokensUsed, 1_000);
eq(b.snapshot().requestsUsed, 3);

eq(b.resetIfNewDay(), false, 'same day: no reset');
clock = new Date(2026, 11, 18, 0, 1); // next local day
eq(b.resetIfNewDay(), true, 'new date resets the day');
deep(b.remaining(), { tokens: 1_000, requests: 3 });
eq(b.canSpend(), true);
eq(b.snapshot().date, '2026-12-18');

const b2 = createBudget({ tokenLimit: 10, requestLimit: 1, now: () => clock });
eq(b2.dailyTokenLimit, 10, 'short option names work');
b2.recordUsage({ tokens: 25, requests: 1 }); // overshoot is recorded, not hidden
eq(b2.snapshot().tokensUsed, 25);
eq(b2.snapshot().tokensLeft, 0);
eq(b2.exceeded, true);
b2.reset();
eq(b2.snapshot().tokensUsed, 0);

console.log(`adv-router tests: passed (${n} checks)`);
