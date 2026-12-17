// Advanced fork (P1): core reply strings in English, Hindi (Devanagari) and Hinglish (Roman Hindi, the owner's
// everyday register). Pure data plus t(): no I/O, so every surface (chat, voice, cards) can share the same lines.
// Owner: Rajput Yash Singh. AGPL fork; free tiers only; not for publishing as a separate product.

export const LANGS = Object.freeze(['en', 'hi', 'hinglish']);
export const DEFAULT_LANG = 'hinglish';

// {name}/{title}/{time}/{action}/{message} are filled by t(). Snake_case aliases point at the same lines so
// callers used to either naming style don't need a translation layer of their own.
const en = {
  greeting: "Hi {name}, I'm here. What shall we do?",
  reminderSet: "Done, I'll remind you about {title} at {time}.",
  budgetStop: "Today's free budget is over, so I'm stopping here. We can try again tomorrow, or use a local model.",
  approvalAsk: 'Shall I {action}? Please say yes or no.',
  done: 'Done, {action}.',
  error: 'Something went wrong: {message}. Please try once more.',
};
const hi = {
  greeting: 'नमस्ते {name}, मैं यहीं हूँ। बताइए, क्या करना है?',
  reminderSet: 'ठीक है, {time} पर {title} का रिमाइंडर लगा दिया है।',
  budgetStop: 'आज का मुफ़्त बजट ख़त्म हो गया है, इसलिए मैं यहीं रुक रहा हूँ। कल फिर कोशिश करते हैं, या लोकल मॉडल इस्तेमाल कीजिए।',
  approvalAsk: 'क्या मैं {action} कर दूँ? हाँ या ना बोलिए।',
  done: 'हो गया, {action}।',
  error: 'कुछ गड़बड़ हो गई: {message}। एक बार फिर कोशिश कीजिए।',
};
const hinglish = {
  greeting: 'Namaste {name}, main yahin hoon. Batao, kya karna hai?',
  reminderSet: 'Theek hai, {time} par {title} ka reminder set kar diya hai.',
  budgetStop: 'Aaj ka free budget khatm ho gaya hai, isliye main yahin ruk raha hoon. Kal phir try karte hain, ya local model use karo.',
  approvalAsk: 'Kya main {action} kar doon? Haan ya na bolo.',
  done: 'Ho gaya, {action}.',
  error: 'Kuch gadbad ho gayi: {message}. Ek baar phir try karo.',
};
const alias = (table) =>
  Object.freeze({
    ...table,
    reminder_set: table.reminderSet,
    budget_stop: table.budgetStop,
    approval_ask: table.approvalAsk,
  });
export const STRINGS = Object.freeze({ en: alias(en), hi: alias(hi), hinglish: alias(hinglish) });
export const MESSAGES = STRINGS; // same table, friendlier name for some callers

/** 'hi-IN' / 'Hindi' / 'hinglish' / 'en-US' → one of LANGS; anything unknown falls back to the default. */
export function normalizeLang(lang) {
  const l = String(lang ?? '')
    .trim()
    .toLowerCase()
    .replace('_', '-');
  if (l === 'hinglish' || l === 'hi-latn' || l.startsWith('hi-latn-')) return 'hinglish';
  if (l === 'hi' || l === 'hindi' || l.startsWith('hi-')) return 'hi';
  if (l === 'en' || l === 'english' || l.startsWith('en-')) return 'en';
  return DEFAULT_LANG;
}
export const isSupportedLang = (lang) =>
  LANGS.includes(
    String(lang ?? '')
      .trim()
      .toLowerCase(),
  );

/**
 * t('hinglish', 'reminderSet', { title: 'gym', time: 'subah 9 baje' })
 * Fallback chain: asked language → English → the key itself (so a missing line is visible, never blank).
 * A variable that wasn't supplied stays as {var} in the text, for the same reason.
 */
export function t(lang, key, vars = {}) {
  const table = STRINGS[normalizeLang(lang)];
  const line = table?.[key] ?? STRINGS.en[key] ?? String(key ?? '');
  return line.replace(/\{(\w+)\}/g, (whole, name) =>
    vars != null && Object.hasOwn(vars, name) && vars[name] != null ? String(vars[name]) : whole,
  );
}
export default t;
