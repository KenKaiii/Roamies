// "Stop listening": a command of its own (not "Stop"), off until the wake phrase is said again. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const side = fs.readFileSync(new URL('../sidekick.mjs', import.meta.url), 'utf8');
const rust = fs.readFileSync(new URL('../../src-tauri/voice-win/src/main.rs', import.meta.url), 'utf8');
const wake = fs.readFileSync(new URL('../../src-tauri/voice-win/src/wake.rs', import.meta.url), 'utf8');
const bridge = fs.readFileSync(new URL('../../src-tauri/src/voice.rs', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../../src-tauri/src/main.rs', import.meta.url), 'utf8');

// The sidecar's own check of a take that came through as text.
const src = side.match(/const STOP_LISTENING = [\s\S]*?\nconst saysStopListening = [^\n]*/)[0];
const { saysStopListening } = vm.runInNewContext(`${src}\n({ saysStopListening })`);
for (const t of ['Stop listening.', 'stop listening', 'Stop listening to me', 'okay, stop listening please', 'Jarvis, stop listening now']) assert.ok(saysStopListening(t), `stops: ${t}`);
for (const t of ['Stop.', 'stop', 'stop listening to music', "don't stop listening", 'why did you stop listening', 'stop the recording', '']) assert.ok(!saysStopListening(t), `doesn't stop: ${t}`);

// The wiring: the helper hears it, the sidecar stops answering and doesn't listen after replies until the wake phrase.
assert.match(side, /let listenOff = false;/, 'listening off is remembered');
assert.match(side, /function stopListening\(\) \{\s*listenOff = true;\s*autoTurn = null;\s*interruptQuietly\('stop listening'\);\s*speech\.stop\(\);/, 'it stops the reply and the speech');
assert.match(side, /send\(\{ type: 'listen_off' \}\)/, 'and tells the helper');
assert.match(side, /if \(listenOff \|\| m\.turn !== autoTurn/, 'no auto-listen while it is off');
assert.match(side, /m\.type === 'stop_listening'\) stopListening\(\)/, 'the helper saying so turns it off');
assert.match(side, /m\.state === 'listening'\) \{ listenOff = false;/, 'a take (the wake phrase) turns it back on');
assert.match(side, /if \(saysStopListening\(text\)\)/, 'a take that came through as text is caught too');
assert.match(bridge, /Some\("stop_listening"\) => renamed\("stop_listening"\)/, 'the bridge passes it to the sidecar');
assert.match(app, /Some\("listen_off"\) => to_voice\(app, &json!\(\{ "cmd": "listen_off" \}\)\)/, 'and the command back to the helper');
assert.match(rust, /Some\("listen_off"\) => self\.stop_listening\(\)/, 'the helper takes it');
assert.match(rust, /if wake::stop_listening\(&text\) \{\s*log\("wake: heard Stop listening"\);/, 'the wake listener hears it');
assert.match(rust, /wake::stop_listening\(&text\) && matches!\(self\.phase, Phase::Armed/, 'so does a take');
assert.match(rust, /self\.listen_off = false; \/\/ the wake phrase turns listening back on/, 'the wake phrase turns it back on');
assert.match(rust, /let on = on && !self\.listen_off;/, 'Stop is not listened for while it is off');
assert.match(wake, /const STOP_LISTENING: \[&\[&str\]; 2\] = \[&\["stop", "listening"\], &\["stop", "listening", "to", "me"\]\];/, 'Stop listening is its own command');
assert.doesNotMatch(wake.match(/const INTERRUPTS: \[&\[&str\]; \d+\] = \[[\s\S]*?\];/)[0], /"listening"/, 'and not one of the Stop words');
