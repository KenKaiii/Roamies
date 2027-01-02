// Advanced fork (P1): Hinglish reminder parsing. "kal subah 9 baje gym yaad dilana", "10 minute me paani peena",
// "har shukravar 9 baje report bhejna", "roz subah 8 baje uthna" → { title, at (ISO), repeat, weekday }.
// Pure and clock-injectable (pass `now`) so tests never depend on the wall clock. No time found → null.
// weekday is the JS day number (0 = Sunday … 6 = Saturday) when a weekday was named, else null.

const DEV_DIGITS = { '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9' };
// A few Devanagari keywords, transliterated up front so one set of patterns covers both scripts.
const DEV_WORDS = [
  [/याद\s+दिलाना|याद\s+दिला\s+दो|याद\s+दिलाओ/g, 'yaad dilana'],
  [/शुक्रवार/g, 'shukravar'],
  [/सोमवार/g, 'somvar'],
  [/मंगलवार/g, 'mangalvar'],
  [/बुधवार/g, 'budhvar'],
  [/गुरुवार|बृहस्पतिवार/g, 'guruvar'],
  [/शनिवार/g, 'shanivar'],
  [/रविवार/g, 'ravivar'],
  [/कल/g, 'kal'],
  [/आज/g, 'aaj'],
  [/परसों/g, 'parso'],
  [/सुबह/g, 'subah'],
  [/शाम/g, 'shaam'],
  [/रात/g, 'raat'],
  [/दोपहर/g, 'dopahar'],
  [/बजे/g, 'baje'],
  [/मिनट/g, 'minute'],
  [/घंटे|घंटा/g, 'ghante'],
  [/बाद/g, 'baad'],
  [/रोज़|रोज/g, 'roz'],
  [/हर/g, 'har'],
  [/मुझे/g, 'mujhe'],
  [/में/g, 'me'],
];
const NUM_WORDS = {
  ek: 1,
  do: 2,
  teen: 3,
  tin: 3,
  char: 4,
  chaar: 4,
  paanch: 5,
  panch: 5,
  chhe: 6,
  chhah: 6,
  saat: 7,
  sat: 7,
  aath: 8,
  nau: 9,
  dus: 10,
  das: 10,
  gyarah: 11,
  barah: 12,
  pandrah: 15,
  bees: 20,
  tees: 30,
  chalis: 40,
  pachaas: 50,
  saath: 60,
};
const WEEKDAYS = {
  ravivar: 0,
  ravivaar: 0,
  itvar: 0,
  sunday: 0,
  somvar: 1,
  somvaar: 1,
  monday: 1,
  mangalvar: 2,
  mangalvaar: 2,
  tuesday: 2,
  budhvar: 3,
  budhvaar: 3,
  wednesday: 3,
  guruvar: 4,
  guruvaar: 4,
  brihaspativar: 4,
  thursday: 4,
  shukravar: 5,
  shukravaar: 5,
  friday: 5,
  shanivar: 6,
  shanivaar: 6,
  saturday: 6,
};
const PERIOD = '(subah|shaam|sham|raat|dopahar)';
const NUM = `(\\d+|${Object.keys(NUM_WORDS).join('|')}|aadha|aadhe|dedh)`;

const numOf = (s) => (s === 'aadha' || s === 'aadhe' ? 0.5 : s === 'dedh' ? 1.5 : (NUM_WORDS[s] ?? Number(s)));

/** 12-hour clock + day-part word → 24-hour clock. raat 9 = 21, raat 1 = 1, dopahar 3 = 15, shaam 7 = 19. */
function to24(hour, period, ampm) {
  if (ampm === 'pm') return hour === 12 ? 12 : hour + 12;
  if (ampm === 'am') return hour === 12 ? 0 : hour;
  if (period === 'subah') return hour === 12 ? 0 : hour;
  if (period === 'dopahar') return hour === 12 ? 12 : hour + 12;
  if (period === 'shaam' || period === 'sham') return hour === 12 ? 12 : hour + 12;
  if (period === 'raat') return hour === 12 ? 0 : hour >= 5 ? hour + 12 : hour;
  return hour;
}

/** Cut the matched spans (and reminder filler) out of the text; what is left is the title. */
function titleOf(text, spans) {
  let s = text;
  for (const [a, b] of [...spans].sort((x, y) => y[0] - x[0])) s = s.slice(0, a) + ' ' + s.slice(b);
  s = s
    .replace(/\b(yaad\s+dilana|yaad\s+dila\s+do|yaad\s+dilao|yaad\s+dila\s+dena|yaad\s+dilana\s+hai)\b/gi, ' ')
    .replace(/\b(reminder\s+(set|laga|lagao|lagana)(\s+(karo|do|dena|hai))?|remind\s+(me|karna|karo))\b/gi, ' ')
    .replace(/\b(mujhe|please|kripya|plz)\b/gi, ' ')
    .replace(/\b(har\s+roz|har\s+din|har\s+hafte|har\s+hafta|roz|daily|har)\b/gi, ' ')
    .replace(/\b(aaj|kal|parso|parson|agle|agla|agli|next)\b/gi, ' ')
    .replace(/\b(subah|shaam|sham|raat|dopahar)(\s+ko)?\b/gi, ' ')
    .replace(new RegExp(`\\b(${Object.keys(WEEKDAYS).join('|')})\\b`, 'gi'), ' ')
    .replace(/[,.;:!?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(ki|ke\s+liye|ko|aur)\s+/i, '')
    .replace(/\s+(hai|hoga)\s*$/i, (m) => (s.trim().split(/\s+/).length > 1 ? '' : m))
    .trim();
  return s || 'Reminder';
}

const atTime = (base, hour, minute) => {
  const d = new Date(base);
  d.setHours(hour, minute, 0, 0);
  return d;
};
const plusDays = (d, n) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};

/**
 * Parse a Hinglish reminder. Returns { title, at: ISO string, repeat: null|'daily'|'weekly', weekday } or null
 * when no time is present. Rules worth knowing:
 *  - a bare "9 baje" means the next 9 o'clock (today 9am, else today 9pm, else tomorrow 9am);
 *  - with a day word ("kal 9 baje") the hour is taken as written (9 = morning);
 *  - "aaj" is honoured literally even if that time has passed; daily/weekly roll to their next occurrence.
 */
export function parseHinglishReminder(text, now = new Date()) {
  if (text == null) return null;
  let raw = String(text).replace(/[०-९]/g, (c) => DEV_DIGITS[c]);
  for (const [re, to] of DEV_WORDS) raw = raw.replace(re, to);
  const lower = raw.toLowerCase();
  const base = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date(now);
  if (Number.isNaN(base.getTime())) return null;

  // Relative first: "10 minute me …", "2 ghante baad …", "aadha ghanta baad …".
  const rel = new RegExp(
    `\\b${NUM}\\s*(minute|minutes|min|ghante|ghanta|ghantay|hour|hours|hr|second|seconds|sec)\\s*(ke\\s+baad|ke\\s+andar|baad|bad|mein|me)\\b`,
  ).exec(lower);
  if (rel) {
    const n = numOf(rel[1]);
    if (!(n > 0)) return null;
    const unitMs = /^g|^h/.test(rel[2]) ? 3_600_000 : /^s/.test(rel[2]) ? 1_000 : 60_000;
    const at = new Date(base.getTime() + n * unitMs);
    return { title: titleOf(raw, [[rel.index, rel.index + rel[0].length]]), at: at.toISOString(), repeat: null, weekday: null };
  }

  // Absolute: a day-part and/or "baje"/am/pm must be present, so a stray number in the title is never a time.
  const timeRe = new RegExp(
    `\\b(?:${PERIOD}\\s+(?:ko\\s+)?)?(\\d{1,2}|${Object.keys(NUM_WORDS).join('|')})(?:[:.](\\d{2}))?\\s*(baje|am|pm)?(?:\\s+${PERIOD})?\\b`,
    'g',
  );
  let m = null;
  let hit = timeRe.exec(lower);
  while (hit !== null) {
    if (hit[1] || hit[4] || hit[5]) {
      m = hit;
      break;
    } // needs subah/shaam/… or baje/am/pm
    hit = timeRe.exec(lower);
  }
  if (!m) return null;
  const hour12 = numOf(m[2]);
  const minute = m[3] ? Number(m[3]) : 0;
  const period = m[1] ?? m[5] ?? null;
  const ampm = m[4] === 'am' || m[4] === 'pm' ? m[4] : null;
  if (!(hour12 >= 1 && hour12 <= 12) || minute > 59) return null;
  const hour = to24(hour12, period, ampm);
  const spans = [[m.index, m.index + m[0].length]];

  const weekdayWord = Object.keys(WEEKDAYS).find((w) => new RegExp(`\\b${w}\\b`).test(lower));
  const weekday = weekdayWord ? WEEKDAYS[weekdayWord] : null;
  const daily = /\b(roz|har\s+roz|har\s+din|daily)\b/.test(lower);
  const weekly = /\bhar\s+(hafte|hafta|week)\b/.test(lower) || (weekday !== null && /\bhar\b/.test(lower));
  const nextWord = /\b(agle|agla|agli|next)\b/.test(lower);
  const dayOffset = /\bparso\b|\bparson\b/.test(lower) ? 2 : /\bkal\b/.test(lower) ? 1 : /\baaj\b/.test(lower) ? 0 : null;

  let at;
  if (daily) {
    at = atTime(base, hour, minute);
    if (at <= base) at = plusDays(at, 1);
    return { title: titleOf(raw, spans), at: at.toISOString(), repeat: 'daily', weekday: null };
  }
  if (weekday !== null || weekly) {
    const target = weekday ?? base.getDay();
    const ahead = (target - base.getDay() + 7) % 7;
    at = plusDays(atTime(base, hour, minute), ahead);
    if (at <= base || (nextWord && ahead === 0)) at = plusDays(at, 7);
    if (dayOffset !== null && weekday === null) at = atTime(plusDays(base, dayOffset), hour, minute);
    return { title: titleOf(raw, spans), at: at.toISOString(), repeat: weekly ? 'weekly' : null, weekday: target };
  }
  if (dayOffset !== null) {
    at = atTime(plusDays(base, dayOffset), hour, minute); // "aaj" stays today, even if past: the user said aaj
    return { title: titleOf(raw, spans), at: at.toISOString(), repeat: null, weekday: null };
  }
  // No day named: the next time the clock shows that hour (with a day-part, that reading is fixed).
  at = atTime(base, hour, minute);
  if (at <= base) {
    const evening = !period && !ampm && hour < 12 ? atTime(base, hour + 12, minute) : null;
    at = evening && evening > base ? evening : plusDays(at, 1);
  }
  return { title: titleOf(raw, spans), at: at.toISOString(), repeat: null, weekday: null };
}
export default parseHinglishReminder;
