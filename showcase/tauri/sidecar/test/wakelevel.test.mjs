// Wake word sensitivity: the setting, what the panel says for it, and that it reaches both voice helpers. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { WAKE_LEVELS, WAKE_LEVEL_HINT, wakeLevel } from '../wakename.mjs';

assert.deepEqual(WAKE_LEVELS, ['strict', 'normal', 'easy']);
assert.equal(wakeLevel({}), 'normal', 'normal unless chosen');
assert.equal(wakeLevel(null), 'normal');
assert.equal(wakeLevel({ wakeLevel: 'easy' }), 'easy');
assert.equal(wakeLevel({ wakeLevel: 'loud' }), 'normal', 'an unknown value falls back');
for (const l of WAKE_LEVELS) assert.match(WAKE_LEVEL_HINT[l]('Jarvis'), /Jarvis/);

const rd = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
const side = rd('../sidekick.mjs'), shell = rd('../../src-tauri/src/main.rs'), mac = rd('../../src-tauri/voice/main.swift');
const win = rd('../../src-tauri/voice-win/src/main.rs'), rules = rd('../../src-tauri/voice-win/src/wake.rs'), panel = rd('../../../panel/panel.js');
assert.match(side, /type: 'voice_config'[^\n]*wakeLevel: wakeLevel\(config\)/, 'the sidecar sends it with the voice settings');
assert.match(side, /id\.startsWith\('wakelevel:'\) && WAKE_LEVELS\.includes/, 'the panel can change it, to known levels only');
assert.match(shell, /"cmd": "wake_level", "level": level/, 'the shell passes it to the voice helper');
assert.match(mac, /case "wake_level":/, 'the Mac helper takes it');
assert.match(win, /Some\("wake_level"\) =>/, 'the Windows and Linux helper takes it');
for (const w of ['"hello", "okay", "ok"', '"a", "yo", "hej"', '"jgc", "ckq", "szc", "fv", "td", "bp"']) {
  assert.ok(mac.includes(w) && rules.includes(w), `Mac and Windows have the same rules: ${w}`);
}
assert.match(panel, /picks\('Wake word sensitivity'/, 'the panel shows the picker');
// The panel's copy of the hints matches the sidecar's.
for (const l of WAKE_LEVELS) assert.ok(panel.includes(WAKE_LEVEL_HINT[l]('${n}').replace(/\$\{n\}/g, '${n}')), `panel hint for ${l}`);
console.log('wake sensitivity tests: passed');
