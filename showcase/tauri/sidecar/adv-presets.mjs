// Routine presets (Roamies Advanced fork) — AGPL-3.0-only.
// Loadable starting points for scheduled jobs (see jobs.mjs). Every preset ships
// DISABLED: loading a preset never starts anything; the user reviews the steps
// and enables it explicitly. Steps are instructions for the agent, with the
// guardrails written in (approval before sending/uploading, paper trading only).

export const ROUTINE_PRESETS = Object.freeze([
  Object.freeze({
    id: 'youtube-upload-checklist',
    title: 'YouTube upload checklist',
    scheduleHint: 'Roz shaam 6 baje, ya har upload se pehle',
    cron: '0 18 * * *',
    enabled: false,
    steps: Object.freeze([
      'Pehle confirm karo ki sahi channel selected hai — galat channel par upload kabhi nahi.',
      'Title, description aur tags check karo; description me koi personal jaankari (email/phone) nahi honi chahiye.',
      'Thumbnail saaf dikh raha hai ya nahi, aur uspar likha text video se match karta hai ya nahi, verify karo.',
      'Audience "not made for kids" aur AI disclosure sahi set hai ya nahi, check karo.',
      'Copyright/visibility checks poore hone ka wait karo; koi check fail ho to upload roko aur report karo.',
      'Upload sirf tab karo jab user ne usi video ke liye saaf "upload karo" kaha ho — checklist khud upload ki permission nahi hai.',
      'Publish ke baad subscribe/comment prompt ka exact text user ko do; pin hua hai aisa tabhi kaho jab khud verify kiya ho.',
    ]),
  }),
  Object.freeze({
    id: 'job-hunt-followup',
    title: 'Job hunt follow-up',
    scheduleHint: 'Hafta ke dinon (Mon-Fri) subah 10 baje',
    cron: '0 10 * * 1-5',
    enabled: false,
    steps: Object.freeze([
      'Pichhle applications ke replies check karo aur har reply ka saar ek line me do.',
      'Jin applications ko 7+ din ho gaye aur reply nahi aaya, unke liye follow-up draft banao — bhejo mat.',
      'Har send/submit se pehle user ki saaf approval lo; "ok" jaisi vague baat approval nahi hai.',
      'Marks/percentages hamesha exact likho, kabhi round-up mat karo; jo experience nahi hai wo claim mat karo.',
      'Koi bhi job fee, deposit ya paid "training" maange to use fraud samjho, paisa kabhi mat do, aur user ko batao.',
      'Sirf official company portals/addresses use karo; eligibility (cutoff, location, experience) pehle check karo.',
    ]),
  }),
  Object.freeze({
    id: 'paper-trading-journal',
    title: 'Paper trading journal',
    scheduleHint: 'Hafta ke dinon (Mon-Fri) market band hone ke baad, 3:45 PM',
    cron: '45 15 * * 1-5',
    enabled: false,
    steps: Object.freeze([
      'PAPER TRADING ONLY: ye sirf journal/simulation hai. Asli paisa, asli order, broker login — kabhi nahi.',
      'Aaj ka plan aur asal price movement journal me likho: entry zone, stop, target, aur kya hua.',
      'Charges (brokerage, STT, GST, slippage) ghata kar hi paper P&L likho; bina charges wala munafa jhooth hai.',
      '"AAJ NO TRADE" ek sahi result hai — zabardasti trade mat banao, aur hypothetical munafa count mat karo.',
      'Rule-follow count aur kul paper trades ka hisaab rakho; jab tak 30+ paper trades charges ke baad positive na hon, real-money ki baat hi mat karo.',
      'Koi stock "pakka munafa" keh kar mat do; ye research hai, tip service nahi.',
    ]),
  }),
  Object.freeze({
    id: 'mca-study-deadlines',
    title: 'MCA study & deadlines',
    scheduleHint: 'Roz subah 8 baje',
    cron: '0 8 * * *',
    enabled: false,
    steps: Object.freeze([
      'Aaj aur aane wale 7 din ki deadlines dekho: assignments, project milestones, viva, fees, forms.',
      'Har deadline ke liye "kya bacha hai" ek line me batao, aur sabse paas wali deadline sabse pehle rakho.',
      'Aaj ke liye ek chhota, pakka study block suggest karo (topic + samay), poora syllabus ek din me mat thopo.',
      'Jo deadline nikal gayi ho use chhupao mat — saaf batao aur agla kadam (extension/mail) draft karke do.',
      'College ko kuch bhejna ho to pehle draft dikhao; bina approval ke kuch send/submit mat karo.',
    ]),
  }),
]);

const CRON_FIELD = /^(\*|\d{1,2})([-,]\d{1,2})*(\/\d{1,2})?$/;

/** validatePreset(preset) -> { ok, errors[] } — never throws. */
export function validatePreset(preset) {
  const errors = [];
  if (!preset || typeof preset !== 'object' || Array.isArray(preset)) {
    return { ok: false, errors: ['preset must be an object'] };
  }
  if (typeof preset.id !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(preset.id)) {
    errors.push('id must be a lowercase slug like "job-hunt-followup"');
  }
  if (typeof preset.title !== 'string' || !preset.title.trim()) errors.push('title must be a non-empty string');
  if (typeof preset.scheduleHint !== 'string' || !preset.scheduleHint.trim()) {
    errors.push('scheduleHint must be a non-empty string');
  }
  const cron = typeof preset.cron === 'string' ? preset.cron.trim().split(/\s+/) : [];
  if (cron.length !== 5 || !cron.every((f) => CRON_FIELD.test(f))) {
    errors.push('cron must be a 5-field cron expression like "0 10 * * 1-5"');
  } else {
    const ranges = [
      [0, 59],
      [0, 23],
      [1, 31],
      [1, 12],
      [0, 7],
    ];
    cron.forEach((field, i) => {
      for (const n of field.match(/\d+/g) ?? []) {
        if (Number(n) < ranges[i][0] || Number(n) > ranges[i][1]) {
          errors.push(`cron field ${i + 1} value ${n} is out of range ${ranges[i][0]}-${ranges[i][1]}`);
        }
      }
    });
  }
  if (!Array.isArray(preset.steps) || preset.steps.length === 0 || !preset.steps.every((s) => typeof s === 'string' && s.trim())) {
    errors.push('steps must be a non-empty array of non-empty strings');
  }
  if (preset.enabled !== undefined && typeof preset.enabled !== 'boolean') {
    errors.push('enabled must be true or false');
  }
  return { ok: errors.length === 0, errors };
}

export const listPresets = () => ROUTINE_PRESETS.map((p) => ({ ...p, steps: [...p.steps] }));

export function getPreset(id) {
  const p = ROUTINE_PRESETS.find((x) => x.id === id);
  return p ? { ...p, steps: [...p.steps] } : null;
}

/**
 * presetToJob(preset) -> { name, schedule, prompt, enabled }
 * The shape a jobs loader consumes. Built-in presets stay disabled until the
 * user enables them; prompt carries the steps plus the standing guardrail.
 */
export function presetToJob(preset) {
  const { ok, errors } = validatePreset(preset);
  if (!ok) throw new TypeError(`Invalid preset: ${errors.join('; ')}.`);
  const steps = preset.steps.map((s, i) => `${i + 1}. ${s.trim()}`).join('\n');
  return {
    name: preset.title.trim(),
    schedule: preset.cron.trim(),
    prompt: `${preset.title.trim()} (${preset.scheduleHint.trim()}).\n\nSteps:\n${steps}\n\nGuardrail: kuch bhi send, submit, upload ya order karne se pehle user ki saaf approval lo. Report me sirf wahi kaho jo verify kiya ho.`,
    enabled: preset.enabled === true,
  };
}
