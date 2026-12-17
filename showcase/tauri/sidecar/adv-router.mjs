// Advanced fork (P2): free-tier model routing with a hard daily budget. Every preset costs 0 — the owner's
// rule is free tiers only — so routing is "cheapest capable" with task preference breaking ties, and when the
// day's free budget is spent (or the net is down) it falls back to the local Ollama model in Lite mode instead
// of quietly spending money. Model names are placeholders: free catalogues change, the user fills in the exact
// free model id their key can use. Pure decisions only; no network calls happen here.

export const FREE_PRESETS = Object.freeze([
  Object.freeze({
    id: 'gemini-free',
    provider: 'gemini',
    label: 'Gemini (free tier)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    model: 'gemini-free-model', // placeholder: set the exact free Gemini model id
    capabilities: Object.freeze({ vision: true, tools: true, context: 1_000_000 }),
    cost: 0,
    local: false,
  }),
  Object.freeze({
    id: 'groq-free',
    provider: 'groq',
    label: 'Groq (free tier)',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'groq-free-model', // placeholder: set the exact free Groq model id
    capabilities: Object.freeze({ vision: false, tools: true, context: 131_072 }),
    cost: 0,
    local: false,
  }),
  Object.freeze({
    id: 'openrouter-free',
    provider: 'openrouter',
    label: 'OpenRouter (free models)',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'openrouter-free-model', // placeholder: a ":free" model id
    capabilities: Object.freeze({ vision: true, tools: true, context: 128_000 }),
    cost: 0,
    local: false,
  }),
  Object.freeze({
    id: 'ollama-local',
    provider: 'ollama',
    label: 'Ollama (local, offline)',
    baseUrl: 'http://localhost:11434/v1',
    model: 'ollama-local-model', // placeholder: the model pulled on this machine
    capabilities: Object.freeze({ vision: false, tools: false, context: 32_768 }),
    cost: 0,
    local: true,
  }),
]);

// What each kind of work needs from a model. Screen work must see; code work must call tools with room to think.
export const TASK_REQUIREMENTS = Object.freeze({
  chat: Object.freeze({ vision: false, tools: false, minContext: 8_000 }),
  screen: Object.freeze({ vision: true, tools: true, minContext: 32_000 }),
  code: Object.freeze({ vision: false, tools: true, minContext: 32_000 }),
  reminder: Object.freeze({ vision: false, tools: false, minContext: 4_000 }),
});
// Tie-break among equally cheap (all free) presets: fast text first for chat/code, vision first for screen,
// local first for reminders (they never needed the cloud).
const TASK_PREFERENCE = {
  chat: ['groq-free', 'gemini-free', 'openrouter-free', 'ollama-local'],
  screen: ['gemini-free', 'openrouter-free', 'groq-free', 'ollama-local'],
  code: ['groq-free', 'openrouter-free', 'gemini-free', 'ollama-local'],
  reminder: ['ollama-local', 'groq-free', 'gemini-free', 'openrouter-free'],
};

const capable = (preset, req) => {
  const c = preset?.capabilities ?? {};
  return (!req.vision || c.vision === true) && (!req.tools || c.tools === true) && (c.context ?? 0) >= req.minContext;
};
const usable = (preset) => preset != null && preset.enabled !== false && preset.available !== false;
const isLocal = (preset) => preset.local === true || preset.provider === 'ollama' || /localhost|127\.0\.0\.1/.test(preset.baseUrl ?? '');

function pick(task, presets) {
  const req = TASK_REQUIREMENTS[task] ?? TASK_REQUIREMENTS.chat;
  const pref = TASK_PREFERENCE[task] ?? TASK_PREFERENCE.chat;
  const rank = (p) => {
    const i = pref.indexOf(p.id);
    return i === -1 ? pref.length : i;
  };
  return (
    presets
      .filter((p) => usable(p) && capable(p, req))
      .sort(
        (a, b) => (a.cost ?? 0) - (b.cost ?? 0) || rank(a) - rank(b) || (b.capabilities?.context ?? 0) - (a.capabilities?.context ?? 0),
      )[0] ?? null
  );
}

const budgetExceededOf = (budget) => {
  if (budget == null) return false;
  if (typeof budget === 'boolean') return budget;
  if (budget.exceeded === true) return true;
  if (typeof budget.canSpend === 'function') return !budget.canSpend();
  if (typeof budget.decision === 'function') return !budget.decision().allowed;
  return budget.exceeded === true || budget.allowed === false;
};

/**
 * Should we drop to Lite (local model, short prompt, few tools)? Yes when offline or the free budget is spent
 * and a local model exists; blocked, with a Hinglish reason, when neither cloud nor local can serve.
 */
export function liteFallbackDecision({ online = true, budgetExceeded = false, hasLocal = false, budget = null } = {}) {
  const spent = budgetExceeded || budgetExceededOf(budget);
  if (online && !spent) {
    return { useLite: false, mode: 'full', allowed: true, reason: 'Net hai aur budget bhi bacha hai, full mode chalega.' };
  }
  if (hasLocal) {
    return {
      useLite: true,
      mode: 'lite',
      allowed: true,
      reason: !online
        ? 'Net nahi hai, isliye local model par Lite mode me kaam kar raha hoon.'
        : 'Aaj ka free budget khatm ho gaya hai, isliye local model par Lite mode me kaam kar raha hoon.',
    };
  }
  return {
    useLite: false,
    mode: 'blocked',
    allowed: false,
    reason: !online
      ? 'Net nahi hai aur local model bhi set nahi hai, isliye abhi jawab nahi de sakta. Net aane par phir try karo.'
      : 'Aaj ka free budget khatm ho gaya hai aur local model bhi set nahi hai, isliye main yahin ruk raha hoon. Kal phir try karte hain.',
  };
}

/**
 * Pick a preset for a task: { preset, presetId, mode: 'full'|'lite'|'blocked', allowed, task, reason }.
 * Online with budget left: the cheapest capable preset (all free; task preference breaks ties). Offline or
 * budget spent: the local preset in Lite mode if it can do the job, else blocked with a Hinglish reason —
 * a paid model is never substituted silently.
 */
export function routeTask({ task = 'chat', online = true, budget = null, budgetExceeded = false, presets = FREE_PRESETS } = {}) {
  const kind = TASK_REQUIREMENTS[task] ? task : 'chat';
  const list = Array.isArray(presets) && presets.length ? presets : FREE_PRESETS;
  const locals = list.filter((p) => usable(p) && isLocal(p));
  const spent = budgetExceeded || budgetExceededOf(budget);

  if (!online || spent) {
    const local = pick(kind, locals);
    if (local) {
      const d = liteFallbackDecision({ online, budgetExceeded: spent, hasLocal: true });
      return { preset: local, presetId: local.id, mode: 'lite', allowed: true, task: kind, reason: d.reason };
    }
    const why = locals.length
      ? kind === 'screen'
        ? 'Local model screen nahi dekh sakta, aur abhi cloud bhi nahi chal sakta. Net aane par ya kal phir try karo.'
        : 'Local model ye kaam nahi kar sakta, aur abhi cloud bhi nahi chal sakta. Net aane par ya kal phir try karo.'
      : liteFallbackDecision({ online, budgetExceeded: spent, hasLocal: false }).reason;
    return { preset: null, presetId: null, mode: 'blocked', allowed: false, task: kind, reason: why };
  }

  const chosen = pick(kind, list);
  if (!chosen) {
    return {
      preset: null,
      presetId: null,
      mode: 'blocked',
      allowed: false,
      task: kind,
      reason: 'Is kaam ke liye koi free model capable nahi mila. Settings me ek free model add karo, paid wala main khud nahi chalaunga.',
    };
  }
  const lite = isLocal(chosen);
  return {
    preset: chosen,
    presetId: chosen.id,
    mode: lite ? 'lite' : 'full',
    allowed: true,
    task: kind,
    reason: lite ? 'Ye kaam local model se ho jayega, Lite mode kaafi hai.' : `${chosen.label ?? chosen.id} chuna hai, free tier par.`,
  };
}

/**
 * A day's free allowance, hard-stopped: once tokens or requests would pass the limit, decision() says no in
 * Hinglish and routeTask falls back to local/Lite. Resets by local calendar date; `now` is injectable.
 */
export class Budget {
  constructor({ dailyTokenLimit = 200_000, dailyRequestLimit = 200, tokenLimit, requestLimit, now = () => new Date() } = {}) {
    this.dailyTokenLimit = tokenLimit ?? dailyTokenLimit;
    this.dailyRequestLimit = requestLimit ?? dailyRequestLimit;
    this.now = now;
    this.date = this.#key(this.#at());
    this.tokensUsed = 0;
    this.requestsUsed = 0;
  }
  #at(at) {
    const d = at instanceof Date ? at : at != null ? new Date(at) : this.now();
    return d instanceof Date ? d : new Date(d);
  }
  #key(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  /** Roll to a fresh day if the date moved; returns true when a reset happened. */
  resetIfNewDay(at) {
    const key = this.#key(this.#at(at));
    if (key === this.date) return false;
    this.date = key;
    this.tokensUsed = 0;
    this.requestsUsed = 0;
    return true;
  }
  reset(at) {
    this.date = this.#key(this.#at(at));
    this.tokensUsed = 0;
    this.requestsUsed = 0;
  }
  /** Record actual usage: recordUsage({ tokens, requests }) or recordUsage(tokens). Overshoot is kept, not hidden. */
  recordUsage(usage = {}, at) {
    this.resetIfNewDay(at);
    const tokens = typeof usage === 'number' ? usage : (usage?.tokens ?? 0);
    const requests = typeof usage === 'number' ? 1 : (usage?.requests ?? 1);
    this.tokensUsed += Math.max(0, Number(tokens) || 0);
    this.requestsUsed += Math.max(0, Number(requests) || 0);
    return this.snapshot(at);
  }
  /** Hard-stop check for a planned spend: { allowed, reason (Hinglish), tokensLeft, requestsLeft, date }. */
  decision(estimate = {}, at) {
    this.resetIfNewDay(at);
    const tokens = typeof estimate === 'number' ? estimate : (estimate?.tokens ?? 0);
    const requests = typeof estimate === 'number' ? 1 : (estimate?.requests ?? 1);
    const tokensLeft = Math.max(0, this.dailyTokenLimit - this.tokensUsed);
    const requestsLeft = Math.max(0, this.dailyRequestLimit - this.requestsUsed);
    if (this.requestsUsed + Math.max(0, Number(requests) || 0) > this.dailyRequestLimit) {
      return {
        allowed: false,
        reason:
          'Aaj ki free request limit khatm ho gayi hai, isliye main yahin ruk raha hoon. Kal phir try karte hain, ya local model use karo.',
        tokensLeft,
        requestsLeft,
        date: this.date,
      };
    }
    if (this.tokensUsed + Math.max(0, Number(tokens) || 0) > this.dailyTokenLimit) {
      return {
        allowed: false,
        reason:
          'Aaj ka free token budget khatm ho gaya hai, isliye main yahin ruk raha hoon. Kal phir try karte hain, ya local model use karo.',
        tokensLeft,
        requestsLeft,
        date: this.date,
      };
    }
    return { allowed: true, reason: 'Budget ke andar hai, aage badho.', tokensLeft, requestsLeft, date: this.date };
  }
  check(estimate, at) {
    return this.decision(estimate, at);
  }
  canSpend(estimate, at) {
    return this.decision(estimate, at).allowed;
  }
  get exceeded() {
    this.resetIfNewDay();
    return this.tokensUsed >= this.dailyTokenLimit || this.requestsUsed >= this.dailyRequestLimit;
  }
  remaining(at) {
    const d = this.decision({ tokens: 0, requests: 0 }, at);
    return { tokens: d.tokensLeft, requests: d.requestsLeft };
  }
  snapshot(at) {
    this.resetIfNewDay(at);
    return {
      date: this.date,
      tokensUsed: this.tokensUsed,
      requestsUsed: this.requestsUsed,
      dailyTokenLimit: this.dailyTokenLimit,
      dailyRequestLimit: this.dailyRequestLimit,
      tokensLeft: Math.max(0, this.dailyTokenLimit - this.tokensUsed),
      requestsLeft: Math.max(0, this.dailyRequestLimit - this.requestsUsed),
      exceeded: this.tokensUsed >= this.dailyTokenLimit || this.requestsUsed >= this.dailyRequestLimit,
    };
  }
}
export const createBudget = (options) => new Budget(options);
