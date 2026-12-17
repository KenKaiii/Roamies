// Advanced settings tree behind the panel's Advanced page: normalize, panel actions, round-trip.
import assert from 'node:assert/strict';
import { advPanelState, applyAdvAction, DEFAULT_ADV, normalizeAdv } from '../adv-settings.mjs';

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

// defaults sane + presets all off + phone off
const d = normalizeAdv(null);
eq(d.lang, 'hinglish');
eq(d.phone.telegram, false);
eq(d.phone.whatsapp, false);
ok(
  Object.values(d.presets).every((v) => v === false),
  'presets ship disabled',
);
eq(d.grounding.click, 0.75);
eq(d.approval.levels.critical, 'block');

// junk on disk is sanitized, never throws
const j = normalizeAdv({
  lang: 'xx',
  router: { dailyTokens: -5, order: ['groq', 'bogus'] },
  grounding: { click: 0.6, ask: 0.9 },
  character: { primary: 'red' },
});
eq(j.router.dailyTokens, 0);
deep(j.router.order, ['groq', 'gemini', 'openrouter', 'ollama']);
ok(j.grounding.ask < j.grounding.click, 'ask threshold stays below click');
eq(j.character.primary, DEFAULT_ADV.character.primary);

// actions round-trip through JSON (settings.json persistence)
let s = d;
const act = (id) => {
  const r = applyAdvAction(s, id);
  eq(r.changed, true, id);
  s = JSON.parse(JSON.stringify(r.settings));
  return r;
};
act('adv:lang:set:hi');
eq(s.lang, 'hi');
act(`adv:wake:set:${encodeURIComponent('Suno Dost')}`);
eq(s.wakePhrase, 'Suno Dost');
act('adv:piper:toggle');
eq(s.piper.on, true);
act(`adv:piper:path:${encodeURIComponent('C:\\piper\\hi.onnx')}`);
eq(s.piper.modelPath, 'C:\\piper\\hi.onnx');
act('adv:router:toggle:groq');
eq(s.router.enabled.groq, false);
act('adv:router:up:ollama');
eq(s.router.order[2], 'ollama');
act('adv:router:tokens:50000');
eq(s.router.dailyTokens, 50000);
act('adv:router:hardstop');
eq(s.router.hardStop, false);
act('adv:approval:level:high=block');
eq(s.approval.levels.high, 'block');
act(`adv:blocklist:add:${encodeURIComponent('My Bank App')}`);
ok(s.approval.blocklist.includes('My Bank App'));
act(`adv:blocklist:remove:${encodeURIComponent('My Bank App')}`);
ok(!s.approval.blocklist.includes('My Bank App'));
const enc = act('adv:memory:encrypt');
eq(s.memory.encrypt, true);
ok(/passphrase/.test(enc.note));
ok(!JSON.stringify(s).toLowerCase().includes('passphrase'), 'passphrase itself never persisted');
act('adv:grounding:click:0.85');
eq(s.grounding.click, 0.85);
act('adv:character:name:Munna');
eq(s.character.name, 'Munna');
act('adv:character:primary:%23ff0000');
eq(s.character.primary, '#ff0000');
act('adv:phone:telegram');
eq(s.phone.telegram, true);
act('adv:phone:pair');
ok(/^\d{6}$/.test(s.phone.pairingCode), '6-digit pairing code');
act('adv:preset:toggle:paper-trading-journal');
eq(s.presets['paper-trading-journal'], true);
act('adv:backup:voicemodel');
eq(s.backup.voiceModelDownload, true);

// unknown actions are no-ops
eq(applyAdvAction(s, 'adv:nope:nope').changed, false);
eq(applyAdvAction(s, 'lite').changed, false);
eq(applyAdvAction(s, null).changed, false);

// panel state carries usage + meta, no secrets
const p = advPanelState(s, { usage: { tokens: 1234, requests: 7 } });
eq(p.usageToday.tokens, 1234);
eq(p.presetsMeta.length, 4);
eq(p.piperStatus, 'path-set');
ok(!/api[_-]?key/i.test(JSON.stringify(p)), 'no api keys in panel state');

console.log(`adv-settings: ${n} checks ok`);
