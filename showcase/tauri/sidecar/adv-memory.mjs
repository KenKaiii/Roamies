// SPDX-License-Identifier: AGPL-3.0-only
// Roamies Advanced (P4): local fact memory with TF-IDF semantic recall.
// Tokenizer handles English, Roman Hinglish and Hindi Devanagari in one pass.
// A small synonym/concept map lets a Hinglish query ("kal video ka kaam yaad
// dilana") recall an English fact ("remind me tomorrow about the YouTube
// video upload work") without any network call or embedding model: tokens in
// one concept group are canonicalised to the same term before TF-IDF cosine.
import { randomBytes } from 'node:crypto';

// ---------- vocabulary ----------

/** Words that carry no recall signal, across the three scripts we accept. */
export const STOPWORDS = new Set([
  // English
  'the',
  'a',
  'an',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'being',
  'to',
  'of',
  'in',
  'on',
  'at',
  'for',
  'with',
  'my',
  'me',
  'i',
  'you',
  'he',
  'she',
  'it',
  'we',
  'they',
  'this',
  'that',
  'these',
  'those',
  'please',
  'about',
  'and',
  'or',
  'but',
  'if',
  'then',
  'so',
  'do',
  'does',
  'did',
  'have',
  'has',
  'had',
  'will',
  'would',
  'can',
  'could',
  'should',
  'am',
  // Roman Hinglish
  'hai',
  'hain',
  'ho',
  'tha',
  'thi',
  'ka',
  'ki',
  'ke',
  'ko',
  'mein',
  'par',
  'aur',
  'ya',
  'bhi',
  'nahi',
  'na',
  'kya',
  'kab',
  'kahan',
  'kaise',
  'mera',
  'meri',
  'mere',
  'mujhe',
  'tum',
  'aap',
  'woh',
  'yeh',
  'ye',
  'wo',
  'ek',
  'lekin',
  'phir',
  'ab',
  'abhi',
  'bhi',
  'hi',
  'se',
  'ne',
  'kar',
  'karo',
  'karna',
  'hoga',
  'hogi',
  'raha',
  'rahi',
  'gaya',
  'gayi',
  'wala',
  'wali',
  // Hindi Devanagari
  'है',
  'हैं',
  'हो',
  'था',
  'थी',
  'का',
  'की',
  'के',
  'को',
  'में',
  'पर',
  'और',
  'या',
  'भी',
  'नहीं',
  'क्या',
  'कब',
  'कहाँ',
  'कैसे',
  'मेरा',
  'मेरी',
  'मेरे',
  'मुझे',
  'तुम',
  'आप',
  'वह',
  'यह',
  'एक',
  'लेकिन',
  'फिर',
  'अब',
  'अभी',
  'ही',
  'से',
  'ने',
  'कर',
  'करो',
  'करना',
  'होगा',
  'रहा',
  'रही',
]);

/**
 * Concept groups: every term in a group means (roughly) the canonical term
 * for recall purposes. Deliberately small and hand-checked — a wrong merge
 * is worse than a missed match. Note "kal" is mapped to tomorrow only
 * (its other sense, yesterday, is left unmapped to avoid false recall).
 */
export const SYNONYM_GROUPS = Object.freeze([
  { canonical: 'reminder', terms: ['reminder', 'remind', 'remember', 'memory', 'yaad', 'याद'] },
  { canonical: 'tomorrow', terms: ['tomorrow', 'kal', 'कल'] },
  { canonical: 'today', terms: ['today', 'aaj', 'आज'] },
  { canonical: 'work', terms: ['work', 'task', 'job', 'kaam', 'काम'] },
  { canonical: 'youtube', terms: ['youtube', 'yt', 'video', 'clip', 'वीडियो'] },
  { canonical: 'upload', terms: ['upload', 'publish', 'अपलोड'] },
  { canonical: 'channel', terms: ['channel', 'चैनल'] },
  { canonical: 'documentary', terms: ['documentary', 'डॉक्यूमेंट्री'] },
  { canonical: 'home', terms: ['home', 'house', 'ghar', 'घर'] },
  { canonical: 'water', terms: ['water', 'paani', 'pani', 'पानी'] },
  { canonical: 'food', terms: ['food', 'meal', 'khana', 'खाना'] },
  { canonical: 'friend', terms: ['friend', 'dost', 'दोस्त'] },
  { canonical: 'money', terms: ['money', 'payment', 'paisa', 'paise', 'पैसा', 'पैसे'] },
  { canonical: 'phone', terms: ['phone', 'mobile', 'call', 'फोन'] },
  { canonical: 'meeting', terms: ['meeting', 'baithak', 'बैठक'] },
  { canonical: 'morning', terms: ['morning', 'subah', 'सुबह'] },
  { canonical: 'evening', terms: ['evening', 'shaam', 'शाम'] },
  { canonical: 'night', terms: ['night', 'raat', 'रात'] },
  { canonical: 'name', terms: ['name', 'naam', 'नाम'] },
  { canonical: 'like', terms: ['like', 'favourite', 'favorite', 'pasand', 'पसंद'] },
  { canonical: 'buy', terms: ['buy', 'purchase', 'kharid', 'kharidna', 'खरीद'] },
  { canonical: 'send', terms: ['send', 'bhej', 'bhejo', 'भेज', 'भेजो'] },
  { canonical: 'family', terms: ['family', 'parivar', 'परिवार'] },
  { canonical: 'mother', terms: ['mother', 'mom', 'maa', 'माँ', 'माता'] },
  { canonical: 'father', terms: ['father', 'dad', 'papa', 'पिता'] },
  { canonical: 'brother', terms: ['brother', 'bhai', 'भाई'] },
  { canonical: 'sister', terms: ['sister', 'behen', 'बहन'] },
  { canonical: 'school', terms: ['school', 'स्कूल'] },
  { canonical: 'college', terms: ['college', 'कॉलेज'] },
  { canonical: 'exam', terms: ['exam', 'test', 'pariksha', 'परीक्षा'] },
  { canonical: 'medicine', terms: ['medicine', 'dawai', 'दवाई'] },
  { canonical: 'doctor', terms: ['doctor', 'डॉक्टर'] },
  { canonical: 'travel', terms: ['travel', 'journey', 'safar', 'yatra', 'सफर', 'यात्रा'] },
  { canonical: 'train', terms: ['train', 'ट्रेन'] },
  { canonical: 'ticket', terms: ['ticket', 'टिकट'] },
  { canonical: 'birthday', terms: ['birthday', 'janamdin', 'जन्मदिन'] },
  { canonical: 'study', terms: ['study', 'padhai', 'पढ़ाई'] },
]);

const CANONICAL = new Map();
for (const g of SYNONYM_GROUPS) for (const t of g.terms) CANONICAL.set(t, g.canonical);

/** term -> every other term in its concept group (empty array if unmapped). */
export const SYNONYMS = Object.freeze(
  Object.fromEntries(SYNONYM_GROUPS.flatMap((g) => g.terms.map((t) => [t, Object.freeze(g.terms.filter((x) => x !== t))]))),
);

/** The concept term a token counts as for TF-IDF (itself when unmapped). */
export const canonicalToken = (token) => CANONICAL.get(token) ?? token;

// ---------- tokenizer ----------

// Letters + combining marks + numbers: Devanagari vowel signs and nukta are
// marks (\p{M}), so they must stay attached to their base letter.
const TOKEN_RE = /[\p{L}\p{M}\p{N}]+/gu;

/** Lowercase, NFC-normalised tokens with stopwords removed. */
export function tokenize(text) {
  if (typeof text !== 'string') throw new TypeError('tokenize expects a string');
  const raw = text.normalize('NFC').toLowerCase().match(TOKEN_RE) ?? [];
  return raw.filter((t) => !STOPWORDS.has(t));
}

/** Tokens plus every synonym of each token (originals first, deduped). */
export function expandTokens(tokens) {
  if (!Array.isArray(tokens)) throw new TypeError('expandTokens expects an array');
  const out = [];
  const seen = new Set();
  for (const t of tokens) {
    for (const x of [t, ...(SYNONYMS[t] ?? [])]) {
      if (!seen.has(x)) {
        seen.add(x);
        out.push(x);
      }
    }
  }
  return out;
}

// ---------- fact store ----------

const clone = (v) => structuredClone(v);

function checkTime(value, field) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${field} must be a finite epoch-ms number or null`);
  }
  return value;
}

/**
 * In-memory fact store. A fact is
 * { id, text, createdAt, source, confidence, expiresAt, tags, expired }.
 * Persistence/encryption live elsewhere (see adv-crypto.mjs helpers);
 * serialize()/MemoryStore.deserialize() round-trip the whole store as JSON.
 */
export class MemoryStore {
  #facts = new Map();
  #now;
  #idGen;

  constructor(factsOrOptions = [], options = {}) {
    const opts = Array.isArray(factsOrOptions) ? options : factsOrOptions;
    this.#now = typeof opts.now === 'function' ? opts.now : () => Date.now();
    this.#idGen = typeof opts.idGen === 'function' ? opts.idGen : () => `mem_${randomBytes(8).toString('hex')}`;
    if (Array.isArray(factsOrOptions)) for (const f of factsOrOptions) this.add(f);
  }

  get size() {
    return this.#facts.size;
  }

  /** Adds a fact from a string or a partial fact object; returns a copy. */
  add(input) {
    const f = typeof input === 'string' ? { text: input } : input;
    if (!f || typeof f !== 'object' || Array.isArray(f)) {
      throw new TypeError('add expects a string or a fact object');
    }
    if (typeof f.text !== 'string' || !f.text.trim()) {
      throw new TypeError('fact text must be a non-empty string');
    }
    const confidence = f.confidence ?? 1;
    if (typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
      throw new RangeError('fact confidence must be a number between 0 and 1');
    }
    const source = f.source ?? 'user';
    if (typeof source !== 'string' || !source.trim()) throw new TypeError('fact source must be a non-empty string');
    const tagsIn = f.tags ?? [];
    if (!Array.isArray(tagsIn) || tagsIn.some((t) => typeof t !== 'string')) {
      throw new TypeError('fact tags must be an array of strings');
    }
    const tags = [...new Set(tagsIn.map((t) => t.trim().toLowerCase()).filter(Boolean))];
    const id = f.id ?? this.#idGen();
    if (typeof id !== 'string' || !id) throw new TypeError('fact id must be a non-empty string');
    if (this.#facts.has(id)) throw new Error(`duplicate fact id: ${id}`);
    const fact = {
      id,
      text: f.text.trim(),
      createdAt: checkTime(f.createdAt, 'createdAt') ?? this.#now(),
      source: source.trim(),
      confidence,
      expiresAt: checkTime(f.expiresAt, 'expiresAt'),
      tags,
      expired: f.expired === true,
    };
    this.#facts.set(id, fact);
    return clone(fact);
  }

  get(id) {
    const f = this.#facts.get(id);
    return f ? clone(f) : null;
  }

  has(id) {
    return this.#facts.has(id);
  }

  /** Removes one fact. Returns true when something was actually forgotten. */
  forget(id) {
    return this.#facts.delete(id);
  }

  clear() {
    this.#facts.clear();
  }

  /** Newest first. Optional { tag, source } filters. Returns copies. */
  list({ tag, source } = {}) {
    let out = [...this.#facts.values()];
    if (tag !== undefined) out = out.filter((f) => f.tags.includes(String(tag).trim().toLowerCase()));
    if (source !== undefined) out = out.filter((f) => f.source === source);
    out.sort((a, b) => b.createdAt - a.createdAt);
    return clone(out);
  }

  /** Facts whose expiresAt has passed at `now` (epoch ms, default: clock). */
  expiredFacts(now = this.#now()) {
    if (typeof now !== 'number' || !Number.isFinite(now)) throw new TypeError('now must be a finite epoch-ms number');
    return clone([...this.#facts.values()].filter((f) => f.expiresAt !== null && f.expiresAt <= now));
  }

  /** Marks every currently-expired fact expired:true; returns those facts. */
  flagExpired(now = this.#now()) {
    const expired = this.expiredFacts(now);
    for (const f of expired) this.#facts.get(f.id).expired = true;
    return expired.map((f) => ({ ...f, expired: true }));
  }

  /** Deletes expired facts; returns how many were pruned. */
  pruneExpired(now = this.#now()) {
    const expired = this.expiredFacts(now);
    for (const f of expired) this.#facts.delete(f.id);
    return expired.length;
  }

  /**
   * TF-IDF cosine search over fact text + tags, with synonym concepts
   * canonicalised first (so Hinglish recalls English and vice versa).
   * Expired facts are excluded unless { includeExpired: true }.
   * Returns [{ fact, score }] best first, score in (0, 1].
   */
  semanticSearch(query, k = 5, { now = this.#now(), includeExpired = false } = {}) {
    if (typeof query !== 'string') throw new TypeError('query must be a string');
    if (!Number.isInteger(k) || k < 1) throw new RangeError('k must be a positive integer');
    const queryTokens = tokenize(query).map(canonicalToken);
    if (!queryTokens.length || !this.#facts.size) return [];

    const docs = [...this.#facts.values()]
      .filter((f) => includeExpired || f.expiresAt === null || f.expiresAt > now)
      .map((fact) => ({
        fact,
        counts: countTokens([...tokenize(fact.text), ...fact.tags.flatMap((t) => tokenize(t))].map(canonicalToken)),
      }));
    if (!docs.length) return [];

    const df = new Map();
    for (const d of docs) for (const term of d.counts.keys()) df.set(term, (df.get(term) ?? 0) + 1);
    const idf = (term) => Math.log((docs.length + 1) / ((df.get(term) ?? 0) + 1)) + 1;
    const vector = (counts) => {
      const v = new Map();
      for (const [term, n] of counts) v.set(term, (1 + Math.log(n)) * idf(term));
      return v;
    };
    const qv = vector(countTokens(queryTokens));
    const qNorm = norm(qv);
    if (!qNorm) return [];

    const scored = [];
    for (const d of docs) {
      const dv = vector(d.counts);
      const dNorm = norm(dv);
      if (!dNorm) continue;
      let dot = 0;
      for (const [term, w] of qv) dot += w * (dv.get(term) ?? 0);
      const score = dot / (qNorm * dNorm);
      if (score > 0) scored.push({ fact: clone(d.fact), score });
    }
    scored.sort((a, b) => b.score - a.score || b.fact.confidence - a.fact.confidence || b.fact.createdAt - a.fact.createdAt);
    return scored.slice(0, k);
  }

  /** Alias with the friendlier name the UI uses. */
  recall(query, k = 5, options = {}) {
    return this.semanticSearch(query, k, options);
  }

  serialize() {
    return JSON.stringify({ version: 1, facts: [...this.#facts.values()] });
  }
  toJSON() {
    return { version: 1, facts: clone([...this.#facts.values()]) };
  }

  static deserialize(json, options = {}) {
    const data = typeof json === 'string' ? JSON.parse(json) : json;
    if (!data || typeof data !== 'object' || data.version !== 1 || !Array.isArray(data.facts)) {
      throw new Error('not a serialised MemoryStore (expected { version: 1, facts: [] })');
    }
    return new MemoryStore(data.facts, options);
  }
}

function countTokens(tokens) {
  const counts = new Map();
  for (const t of tokens) counts.set(t, (counts.get(t) ?? 0) + 1);
  return counts;
}
function norm(v) {
  let s = 0;
  for (const w of v.values()) s += w * w;
  return Math.sqrt(s);
}
