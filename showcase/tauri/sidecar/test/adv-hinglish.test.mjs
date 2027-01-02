// Advanced P1: Hinglish reminder parsing. A fixed local clock (Thu 17 Dec 2026, 08:00) keeps every
// expectation timezone-independent: assertions read the parsed Date back in local time.
// Run: node test/adv-hinglish.test.mjs (also auto-discovered by test/run.mjs)
import assert from 'node:assert/strict';
import { parseHinglishReminder } from '../adv-hinglish.mjs';

let n = 0;
const eq = (a, b, m) => {
  n++;
  assert.equal(a, b, m);
};
const ok = (v, m) => {
  n++;
  assert.ok(v, m);
};

const NOW = new Date(2026, 11, 17, 8, 0, 0); // Thursday
eq(NOW.getDay(), 4, 'fixture is a Thursday');
const parse = (text, now = NOW) => parseHinglishReminder(text, now);
const parts = (r) => {
  const d = new Date(r.at);
  return [d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getDay()];
};

// --- the examples from the spec ---
let r = parse('kal subah 9 baje gym yaad dilana');
eq(r.title, 'gym');
eq(JSON.stringify(parts(r)), JSON.stringify([2026, 11, 18, 9, 0, 5]), 'kal subah 9 = tomorrow 09:00');
eq(r.repeat, null);
eq(r.weekday, null);
ok(/^\d{4}-\d{2}-\d{2}T/.test(r.at), 'at is an ISO string');

r = parse('10 minute me paani peena yaad dilana');
eq(r.title, 'paani peena');
eq(new Date(r.at).getTime() - NOW.getTime(), 10 * 60_000);
eq(r.repeat, null);

r = parse('2 ghante baad mummy ko call karna yaad dilana');
eq(r.title, 'mummy ko call karna', '"ko" inside the title survives');
eq(new Date(r.at).getTime() - NOW.getTime(), 2 * 3_600_000);

r = parse('aaj shaam 7 baje dawai leni hai yaad dilana');
eq(r.title, 'dawai leni');
eq(JSON.stringify(parts(r)), JSON.stringify([2026, 11, 17, 19, 0, 4]), 'aaj shaam 7 = today 19:00');

r = parse('har shukravar 9 baje report bhejna yaad dilana');
eq(r.title, 'report bhejna');
eq(r.repeat, 'weekly');
eq(r.weekday, 5, 'shukravar = Friday = 5');
eq(JSON.stringify(parts(r)), JSON.stringify([2026, 11, 18, 9, 0, 5]), 'next Friday 09:00');

r = parse('roz subah 8 baje uthna yaad dilana', new Date(2026, 11, 17, 7, 0));
eq(r.title, 'uthna');
eq(r.repeat, 'daily');
eq(JSON.stringify(parts(r)), JSON.stringify([2026, 11, 17, 8, 0, 4]), 'roz 8 baje, still ahead today');
r = parse('roz subah 8 baje uthna', new Date(2026, 11, 17, 9, 0));
eq(JSON.stringify(parts(r)), JSON.stringify([2026, 11, 18, 8, 0, 5]), 'roz rolls to tomorrow once passed');
eq(r.repeat, 'daily');

// --- day-parts and am/pm ---
eq(parts(parse('aaj dopahar 3 baje meeting'))[3], 15, 'dopahar 3 = 15:00');
eq(parts(parse('aaj raat 9 baje khana'))[3], 21, 'raat 9 = 21:00');
eq(parts(parse('kal raat 1 baje train'))[3], 1, 'raat 1 = 01:00');
eq(parts(parse('kal subah 12 baje alarm'))[3], 0, 'subah 12 = midnight');
eq(parts(parse('aaj 7 pm gym'))[3], 19);
eq(parts(parse('kal 9 am gym'))[3], 9);
eq(parts(parse('kal 12 pm lunch'))[3], 12);
eq(parts(parse('kal 12 am alarm'))[3], 0);
eq(parts(parse('7 baje shaam ko gym'))[3], 19, 'day-part after the time');
eq(parse('7 baje shaam ko gym jaana').title, 'gym jaana', '"shaam ko" leaves the title');
eq(parts(parse('shaam ko 7 baje gym'))[3], 19, '"shaam ko 7 baje"');
eq(parts(parse('kal subah 9:30 baje class'))[4], 30, 'minutes are kept');
eq(parts(parse('kal subah nau baje class'))[3], 9, 'number words work');
eq(parse('kal subah nau baje class').title, 'class');

// --- bare hour: the next time the clock shows it ---
eq(JSON.stringify(parts(parse('9 baje gym'))), JSON.stringify([2026, 11, 17, 9, 0, 4]), 'before 9 → today 9am');
eq(
  JSON.stringify(parts(parse('9 baje gym', new Date(2026, 11, 17, 10, 0)))),
  JSON.stringify([2026, 11, 17, 21, 0, 4]),
  'after 9am → today 9pm',
);
eq(
  JSON.stringify(parts(parse('9 baje gym', new Date(2026, 11, 17, 22, 0)))),
  JSON.stringify([2026, 11, 18, 9, 0, 5]),
  'after 9pm → tomorrow 9am',
);
eq(
  JSON.stringify(parts(parse('kal 9 baje gym'))),
  JSON.stringify([2026, 11, 18, 9, 0, 5]),
  'with a day word the hour is as written (morning)',
);
eq(JSON.stringify(parts(parse('parso subah 6 baje safar'))), JSON.stringify([2026, 11, 19, 6, 0, 6]), 'parso = +2 days');

// --- weekdays and weekly ---
r = parse('shukravar 9 baje report');
eq(r.repeat, null, 'a bare weekday is one-off');
eq(r.weekday, 5);
eq(parts(r)[2], 18);
r = parse('har guruvar 9 baje review'); // today is Thursday, 08:00 → today 09:00
eq(r.repeat, 'weekly');
eq(r.weekday, 4);
eq(parts(r)[2], 17, 'weekly today, still ahead');
r = parse('har guruvar 7 baje review'); // today 07:00 already passed → next week
eq(parts(r)[2], 24, 'weekly rolls a full week once passed');
r = parse('agle shukravar 9 baje report');
eq(parts(r)[2], 18);
r = parse('har hafte subah 9 baje safai');
eq(r.repeat, 'weekly');
eq(r.weekday, 4, "har hafte alone keeps today's weekday");
eq(parts(r)[2], 17, 'today 09:00 is still ahead of 08:00, so this week');

// --- relative forms ---
eq(new Date(parse('30 minute baad chai').at).getTime() - NOW.getTime(), 30 * 60_000);
eq(new Date(parse('1 ghanta baad chai').at).getTime() - NOW.getTime(), 3_600_000);
eq(new Date(parse('aadha ghanta baad chai').at).getTime() - NOW.getTime(), 30 * 60_000, 'aadha ghanta = 30 min');
eq(new Date(parse('dedh ghanta baad chai').at).getTime() - NOW.getTime(), 90 * 60_000, 'dedh ghanta = 90 min');
eq(new Date(parse('dus minute me chai').at).getTime() - NOW.getTime(), 10 * 60_000, 'dus = 10');
eq(new Date(parse('45 second me alarm').at).getTime() - NOW.getTime(), 45_000);
eq(parse('10 minute me mujhe paani peena yaad dilana').title, 'paani peena', 'mujhe is filler');
eq(parse('mujhe 10 minute me reminder set karo paani ke liye').title, 'paani ke liye');

// --- Devanagari digits and keywords ---
r = parse('kal subah ९ baje gym yaad dilana');
eq(parts(r)[3], 9, 'Devanagari digit ९ = 9');
eq(r.title, 'gym');
r = parse('कल सुबह ९ बजे gym याद दिलाना');
eq(JSON.stringify(parts(r)), JSON.stringify([2026, 11, 18, 9, 0, 5]), 'Devanagari keywords parse');
eq(r.title, 'gym');
r = parse('१० minute me paani');
eq(new Date(r.at).getTime() - NOW.getTime(), 10 * 60_000, '१० = 10');

// --- title hygiene ---
eq(parse('Gym kal subah 9 baje yaad dilana').title, 'Gym', 'title first, case kept');
eq(parse('kal subah 9 baje').title, 'Reminder', 'no title words → a plain default');
eq(parse('please kal subah 9 baje gym yaad dila do').title, 'gym');
eq(parse('roz raat 10 baje diary likhna').title, 'diary likhna');
eq(parse('har roz subah 6 baje walk').repeat, 'daily', 'har roz = daily');
eq(parse('daily subah 6 baje walk').repeat, 'daily');

// --- no time / nonsense → null ---
eq(parse('gym yaad dilana'), null, 'no time at all');
eq(parse('mujhe paani peena hai'), null);
eq(parse(''), null);
eq(parse(null), null);
eq(parse(undefined), null);
eq(parse('kal gym jaana hai'), null, 'a day without an hour is not a time');
eq(parse('25 baje gym'), null, 'hour out of range');
eq(parse('9:75 baje gym'), null, 'minute out of range');
eq(parse('0 minute me gym'), null, 'zero delay is not a reminder');
eq(parse('room 101 me jaana hai'), null, 'a stray number is not a time');
r = parse('room 101 me kal 9 baje jaana hai');
eq(parts(r)[3], 9, '…but the real time beside it still parses');
eq(r.title, 'room 101 me jaana', 'and the number stays in the title');

// aaj is honoured literally, even when the time has passed (the user said aaj)
r = parse('aaj subah 7 baje gym', new Date(2026, 11, 17, 10, 0));
eq(JSON.stringify(parts(r)), JSON.stringify([2026, 11, 17, 7, 0, 4]));

console.log(`adv-hinglish tests: passed (${n} checks)`);
