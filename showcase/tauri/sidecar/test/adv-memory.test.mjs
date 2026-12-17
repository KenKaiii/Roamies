// SPDX-License-Identifier: AGPL-3.0-only
// P4 memory: tokenizer (English/Hinglish/Devanagari), TF-IDF recall across
// languages via the synonym map, expiry handling. Run: node test/adv-memory.test.mjs
import assert from 'node:assert/strict';
import { canonicalToken, expandTokens, MemoryStore, STOPWORDS, SYNONYMS, tokenize } from '../adv-memory.mjs';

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

// --- tokenizer ---
deep(tokenize('Remind me tomorrow, please!'), ['remind', 'tomorrow'], 'english stopwords dropped');
deep(tokenize('Kal video ka kaam yaad dilana'), ['kal', 'video', 'kaam', 'yaad', 'dilana'], 'hinglish tokens, ka dropped');
deep(tokenize('मुझे कल याद दिलाना'), ['कल', 'याद', 'दिलाना'], 'devanagari tokens, मुझे dropped, marks stay attached');
deep(tokenize('Video upload karo kal subah'), ['video', 'upload', 'kal', 'subah'], 'mixed hinglish');
deep(tokenize(''), [], 'empty string');
deep(tokenize('!!! ...'), [], 'punctuation only');
deep(tokenize('Room 302 mein meeting hai'), ['room', '302', 'meeting'], 'numbers kept');
throws(() => tokenize(42), TypeError, 'non-string tokenize throws');
ok(STOPWORDS.has('hai') && STOPWORDS.has('है') && STOPWORDS.has('the'), 'stopwords cover all three scripts');
ok(!STOPWORDS.has('kal') && !STOPWORDS.has('yaad'), 'content words are not stopwords');

// --- synonyms / canonicalisation ---
eq(canonicalToken('yaad'), 'reminder');
eq(canonicalToken('याद'), 'reminder');
eq(canonicalToken('kal'), 'tomorrow');
eq(canonicalToken('कल'), 'tomorrow');
eq(canonicalToken('kaam'), 'work');
eq(canonicalToken('video'), 'youtube');
eq(canonicalToken('unmappedword'), 'unmappedword', 'unmapped token is itself');
ok(SYNONYMS.yaad.includes('reminder') && SYNONYMS.reminder.includes('yaad'), 'synonyms are bidirectional');
const expanded = expandTokens(['kal', 'video']);
ok(expanded.includes('tomorrow') && expanded.includes('youtube') && expanded.includes('kal'), 'expandTokens adds synonyms');
eq(new Set(expanded).size, expanded.length, 'expandTokens dedupes');
throws(() => expandTokens('kal'), TypeError);

// --- add / list / forget ---
let tick = 1000;
const store = new MemoryStore({ now: () => tick++ });
const f1 = store.add('User likes documentary videos');
eq(f1.text, 'User likes documentary videos');
eq(f1.source, 'user', 'default source');
eq(f1.confidence, 1, 'default confidence');
eq(f1.expiresAt, null);
deep(f1.tags, []);
eq(f1.expired, false);
ok(typeof f1.id === 'string' && f1.id.startsWith('mem_'), 'generated id');
const f2 = store.add({ text: '  Meeting in Surat office  ', source: 'chat', confidence: 0.8, tags: ['Work', ' work ', 'Office', ''] });
eq(f2.text, 'Meeting in Surat office', 'text trimmed');
deep(f2.tags, ['work', 'office'], 'tags normalised + deduped');
eq(store.size, 2);
deep(
  store.list().map((f) => f.id),
  [f2.id, f1.id],
  'list newest first',
);
deep(
  store.list({ tag: 'WORK' }).map((f) => f.id),
  [f2.id],
  'list by tag',
);
deep(
  store.list({ source: 'chat' }).map((f) => f.id),
  [f2.id],
  'list by source',
);
eq(store.get(f1.id).text, f1.text);
eq(store.get('nope'), null);
ok(store.has(f1.id) && !store.has('nope'));
// returned facts are copies
const copy = store.get(f1.id);
copy.text = 'mutated';
copy.tags.push('x');
eq(store.get(f1.id).text, f1.text, 'store is isolated from returned copies');
// validation
throws(() => store.add('   '), TypeError, 'blank text');
throws(() => store.add({ text: 'x', confidence: 1.5 }), RangeError, 'confidence > 1');
throws(() => store.add({ text: 'x', confidence: -0.1 }), RangeError, 'confidence < 0');
throws(() => store.add({ text: 'x', tags: 'work' }), TypeError, 'tags must be array');
throws(() => store.add({ text: 'x', expiresAt: 'tomorrow' }), TypeError, 'expiresAt must be epoch ms');
throws(() => store.add({ id: f1.id, text: 'dupe' }), /duplicate fact id/);
eq(store.forget(f2.id), true, 'forget existing');
eq(store.forget(f2.id), false, 'forget again is false');
eq(store.size, 1);

// --- semantic search: plain English ranking ---
const s2 = new MemoryStore();
s2.add('The user uploads documentary videos to YouTube every week');
s2.add('The user lives in Surat and studies at college');
s2.add('Train ticket to Jaipur is booked for the family trip');
const hits = s2.semanticSearch('youtube documentary upload', 3);
eq(hits.length >= 1, true);
ok(hits[0].fact.text.includes('documentary'), 'most relevant fact ranks first');
ok(hits[0].score > 0 && hits[0].score <= 1, 'score in (0,1]');
eq(s2.semanticSearch('youtube documentary upload', 1).length, 1, 'k limits results');
deep(s2.semanticSearch('zzzqqq nonexistent', 3), [], 'no match, no results');
deep(s2.semanticSearch('the and of', 3), [], 'stopword-only query');
deep(new MemoryStore().semanticSearch('anything'), [], 'empty store');
throws(() => s2.semanticSearch('x', 0), RangeError, 'k must be positive');
throws(() => s2.semanticSearch(5), TypeError, 'query must be string');
// identical text scores ~1
const s3 = new MemoryStore();
s3.add('documentary upload schedule');
ok(Math.abs(s3.semanticSearch('documentary upload schedule')[0].score - 1) < 1e-9, 'identical text cosine is 1');
// tags are searchable
const s4 = new MemoryStore();
s4.add({ text: 'Something important', tags: ['passport'] });
eq(s4.semanticSearch('passport')[0].fact.text, 'Something important', 'tags indexed');

// --- cross-language recall: Hinglish query -> English fact (the P4 case) ---
const s5 = new MemoryStore();
const target = s5.add('Remind me tomorrow about the YouTube video upload work');
s5.add('The user likes masala chai in the morning');
s5.add('College exam notes are in the blue folder');
const hinglish = s5.semanticSearch('kal video ka kaam yaad dilana', 3);
ok(hinglish.length >= 1, 'hinglish query finds something');
eq(hinglish[0].fact.id, target.id, 'hinglish query recalls the english fact first');
ok(hinglish[0].score > 0.5, `strong cross-language score (got ${hinglish[0].score})`);
// Devanagari query -> same English fact
const deva = s5.semanticSearch('कल वीडियो का काम याद दिलाना', 3);
eq(deva[0]?.fact.id, target.id, 'devanagari query recalls the english fact');
// English query -> Hinglish fact (reverse direction)
const s6 = new MemoryStore();
const hindiFact = s6.add('Kal subah ghar par paani ki tanki saaf karni hai');
s6.add('Office meeting notes are ready');
eq(s6.recall('tomorrow morning home water tank cleaning')[0]?.fact.id, hindiFact.id, 'english query recalls hinglish fact (recall alias)');
// synonym-only match: yaad <-> reminder with no shared surface token
const s7 = new MemoryStore();
s7.add({ text: 'Reminder set for the dentist appointment' });
s7.add({ text: 'Grocery list has rice and dal' });
eq(s7.semanticSearch('yaad')[0].fact.text.includes('Reminder'), true, 'yaad matches reminder via synonym map');

// --- expiry ---
const s8 = new MemoryStore({ now: () => 5000 });
const old = s8.add({ text: 'Old coupon code for pizza', expiresAt: 4000 });
const fresh = s8.add({ text: 'Fresh coupon code for pizza', expiresAt: 9000 });
s8.add({ text: 'Permanent coupon note' });
deep(
  s8.expiredFacts(5000).map((f) => f.id),
  [old.id],
  'expiredFacts at now',
);
deep(s8.expiredFacts(3999), [], 'nothing expired before its time');
deep(
  s8
    .expiredFacts(9000)
    .map((f) => f.id)
    .sort(),
  [fresh.id, old.id].sort(),
  'expiry is inclusive of expiresAt',
);
throws(() => s8.expiredFacts('now'), TypeError);
const flagged = s8.flagExpired(5000);
deep(
  flagged.map((f) => f.id),
  [old.id],
  'flagExpired returns the expired facts',
);
eq(flagged[0].expired, true);
eq(s8.get(old.id).expired, true, 'flag persists in store');
eq(s8.get(fresh.id).expired, false, 'fresh fact unflagged');
// expired facts are excluded from recall by default, included on request
const recallHits = s8.semanticSearch('coupon code pizza', 5, { now: 5000 });
ok(!recallHits.some((h) => h.fact.id === old.id), 'expired fact excluded from search');
ok(
  recallHits.some((h) => h.fact.id === fresh.id),
  'fresh fact still searchable',
);
const withExpired = s8.semanticSearch('coupon code pizza', 5, { now: 5000, includeExpired: true });
ok(
  withExpired.some((h) => h.fact.id === old.id),
  'includeExpired brings it back',
);
eq(s8.pruneExpired(5000), 1, 'pruneExpired count');
eq(s8.get(old.id), null, 'pruned fact is gone');
eq(s8.pruneExpired(5000), 0, 'nothing left to prune');

// --- serialize round-trip ---
const s9 = new MemoryStore();
s9.add({ text: 'Kal video upload karna hai', tags: ['youtube'], confidence: 0.9, expiresAt: 9999999999999 });
s9.add('Plain fact');
const restored = MemoryStore.deserialize(s9.serialize());
eq(restored.size, 2);
deep(
  restored
    .list()
    .map((f) => f.text)
    .sort(),
  s9
    .list()
    .map((f) => f.text)
    .sort(),
  'texts survive round-trip',
);
eq(restored.semanticSearch('tomorrow youtube upload')[0].fact.confidence, 0.9, 'search works after restore, confidence kept');
eq(MemoryStore.deserialize(s9.toJSON()).size, 2, 'deserialize accepts parsed object');
throws(() => MemoryStore.deserialize('{"version":2,"facts":[]}'), /not a serialised MemoryStore/);
throws(() => MemoryStore.deserialize('{"version":1}'), /not a serialised MemoryStore/);
// constructor from fact array
eq(new MemoryStore([{ text: 'one' }, { text: 'two' }]).size, 2, 'constructor seeds facts');

console.log(`adv-memory: ${checks} checks passed`);
