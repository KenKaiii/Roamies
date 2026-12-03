// Live conversation: what starts and ends it, and what the model is told. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LIVE_PAUSE, LIVE_WAIT, liveLine, saysGoodbye, saysStop, wantsLive } from '../live.mjs';

for (const t of ["Let's talk", "let’s talk about my week", 'Live mode', 'Okay, start a conversation', 'Talk to me', 'can we chat?', "Hey, let's have a chat"]) assert.ok(wantsLive(t), `starts: ${t}`);
for (const t of ['What time is it?', 'Tell me about live music', 'Remind me to talk to Sam', "I'd talk to the bank"]) assert.ok(!wantsLive(t), `doesn't start: ${t}`);

for (const t of ['Bye', 'bye!', 'Okay thanks, bye.', 'Goodbye Jarvis', "That's all for now", 'thanks that’s all', "We're done", 'Stop talking', 'see you later', 'Good night', 'ok cool see ya', 'Bye bye']) assert.ok(saysGoodbye(t), `ends: ${t}`);
for (const t of ['How do I say bye in French?', 'Say goodbye to my mum for me', "That's all I need to know about Rome, what about Paris?", 'Later today remind me', 'Stop the timer', '']) assert.ok(!saysGoodbye(t), `doesn't end: ${t}`);

assert.equal(liveLine(null), '');
assert.equal(liveLine({ on: false }), '');
assert.match(liveLine({ on: true }), /Live conversation: on/);
assert.match(liveLine({ on: true }), /not a report/);
assert.doesNotMatch(liveLine({ on: true }), /goodbye: say/);
assert.match(liveLine({ on: true, ending: true }), /short, warm goodbye/);
assert.ok(LIVE_WAIT >= 3 && LIVE_WAIT <= 15, 'within what the voice helper allows');
// The wiring: what starts it, keeps it listening, and ends it, across the sidecar, the voice bridge and the overlay.
{
  const rd = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
  const side = rd('../sidekick.mjs'), rust = rd('../../src-tauri/src/voice.rs'), host = rd('../../../roamies/host.js'), agent = rd('../../../roamies/agent.js');
  assert.match(side, /m\.mode === 'wake'\) startLive\('wake'\)/, 'the wake word starts it');
  assert.match(side, /!live\.on && wantsLive\(m\.text\)\) startLive\('asked'\)/, "so does \"let's talk\"");
  assert.match(side, /live\.on && saysGoodbye\(m\.text\)\) live\.ending = true/, 'goodbye ends it after one last reply');
  assert.match(side, /const liveNext = live\.on && !live\.ending && byVoice/, 'it listens again after each spoken reply');
  assert.match(side, /wait: live\.on \? LIVE_WAIT/, 'for the live wait');
  assert.match(side, /endLive\('esc'\)/, 'Esc ends it');
  assert.match(side, /m\.code === 'nothing_heard' && live\.on\) \{ endLive\('quiet'\)/, 'silence ends it');
  assert.match(side, /\$\{liveLine\(live, wakeName\(config\)\)\}/, 'the model is told, with the wake name');
  assert.match(side, /if \(notReady\) \{ endLive\('not ready'\)/, 'a request that cannot run ends it');
  assert.match(side, /Date\.now\(\) - live\.last > LIVE_IDLE\) endLive\('idle'\)/, 'and so does a minute of nothing');
  assert.match(side, /if \(busy \|\| voiceBusy \|\| saidPending\) live\.last = Date\.now\(\)/, 'a reply still being said is not nothing going on');
  const panel = rd('../../../panel/panel.js');
  assert.match(panel, /toggle\('Live conversation', needs\(v\.wake \? 'Say the wake word/, 'the wake word is offered wherever there is one, not only on a Mac');
  assert.match(rust, /"type": "voice_state", "state": msg\.get\("state"\), "mode": msg\.get\("mode"\)/, 'the bridge passes the listen mode on');
  assert.match(host, /m\.kind === 'live'/, 'the overlay hears about it');
  assert.match(host, /ghost: !!Roamie\.liveSpoken/, 'spoken replies are ghosted');
  assert.match(agent, /const drawBubble = \(ctx, bb\) => \{\s*if \(bb\.ghost\) return;/, 'a ghost bubble is not drawn');
  assert.match(agent, /b\.ghost = b\.kind === 'speech' && !!opts\.ghost/, 'only speech, never a prompt or an error');
}
// Cutting in: "Hey Jarvis" while it talks, and "Hey Jarvis, stop".
for (const t of ['Stop', 'stop!', 'Wait', 'wait a second', 'Hold on', 'hang on please', 'Shh', 'Okay stop', 'never mind', 'Nevermind.', 'Be quiet', 'Pause']) assert.ok(saysStop(t), `stops: ${t}`);
for (const t of ['Stop the timer', 'Wait for me at 5', 'Hold on to this file for me', 'Pause the music', 'Stop talking', 'bye', '']) assert.ok(!saysStop(t), `doesn't stop: ${t}`);
assert.ok(saysGoodbye('Stop talking'), '"stop talking" still ends the conversation');
assert.ok(LIVE_PAUSE >= 0.8 && LIVE_PAUSE < 1.5, 'a shorter pause than a normal take, within what the helpers allow');
assert.match(liveLine({ on: true }, 'Jarvis'), /never say "Hey Jarvis"/, 'told not to say its own wake phrase');
assert.match(liveLine({ on: true }), /first say a few words out loud/, 'told to speak before tools');
assert.match(liveLine({ on: true, cut: true }), /cut you off mid-reply/);
assert.doesNotMatch(liveLine({ on: true }), /cut you off mid-reply/);
{
  const rd = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
  const side = rd('../sidekick.mjs'), mac = rd('../../src-tauri/voice/main.swift'), win = rd('../../src-tauri/voice-win/src/main.rs'), shell = rd('../../src-tauri/src/main.rs');
  assert.match(side, /on = on && !live\.on;/, 'the wake word is not held while live, so it can cut in');
  assert.match(side, /holdWake\(wantHold\); \/\/ the wake word can cut in/, 'starting live lets go of a hold');
  assert.match(side, /m\.mode === 'wake' && live\.on && \(busy \|\| saidPending\)\) \{ live\.cut = true/, 'cutting in is noticed');
  assert.match(side, /controller\.signal\.aborted && !live\.cut\)\) endLive\('stopped'\)/, 'and doesn\'t end the conversation');
  assert.match(side, /live\.on && saysStop\(m\.text\)\) \{[^\n]*if \(voiceBusy\) live\.relisten = true; else liveListen\(\); return; \}/, '"stop" asks nothing, and listens again once the take is over');
  assert.match(side, /if \(relisten\) \{ live\.relisten = false; liveListen\(\); \}\s*else if \(m\.type === 'voice_state' && m\.state === 'idle' && live\.on && live\.waiting\)/, 'that take ending is not taken for them going quiet');
  assert.match(side, /\.\.\.\(live\.on \? \{ pause: LIVE_PAUSE \} : \{\}\)/, 'live listens send the shorter pause');
  assert.match(side, /liveVoice: true/, 'on by default');
  assert.match(shell, /"pause": msg\.get\("pause"\)/, 'the shell passes the pause on');
  assert.match(mac, /pauseEnd = min\(Self\.pauseEnds, max\(0\.8, pause \?\? Self\.pauseEnds\)\)/, 'the Mac helper uses it');
  assert.match(win, /self\.pause_ends = pause\.unwrap_or\(PAUSE_ENDS\)\.clamp\(0\.8, PAUSE_ENDS\)/, 'and so does the Windows helper');
}
console.log('live conversation tests: passed');
