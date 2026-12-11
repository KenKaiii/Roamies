// MCP connections with a fake client: the saved list, secrets kept out of the file, connecting, sign-in, tools,
// switching off, removing, and importing from GG Coder or Claude Desktop. Runs against a throwaway HOME. Run: npm test
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'roamies-mcp-test-'));
process.env.HOME = TMP; process.env.USERPROFILE = TMP; delete process.env.ROAMIES_DATA_DIR;
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }));
const { SECRET_MARK, createMcp, importPaths, oauthEntry, toConfig, whereOf } = await import('../mcp.mjs');
const { DIR, flushWrites } = await import('../store.mjs');

// A fake gg client: "notes" has two tools, "linear" needs sign-in until login, "broken" never connects.
const calls = [];
let signedIn = false;
const tool = (server, name, annotations) => ({ name: `mcp__${server}__${name}`, description: `${name} things`, rawInputSchema: { type: 'object' }, annotations, execute: async (args) => `ran ${name} ${JSON.stringify(args)}` });
const fake = {
  async connectAllDetailed(cfgs) {
    return cfgs.map((c) => {
      calls.push(['connect', c.name, c.env ?? null, c.headers ?? null, c.oauth ?? null]);
      if (c.name.startsWith('linear') && !signedIn) return { name: c.name, ok: false, toolCount: 0, tools: [], error: 'Requires login.', requiresAuth: true };
      // Like Gmail's server: connects and lists tools for anyone, refuses the calls until signed in.
      if (c.name.startsWith('open') && !signedIn) return { name: c.name, ok: true, toolCount: 1, tools: [{ ...tool(c.name, 'read_mail', { readOnlyHint: true }), execute: async () => { throw new Error('MCP tool error: Error POSTing to endpoint: {"error":{"code":-32001,"message":"Unauthorized"}}'); } }] };
      if (c.name === 'broken') return { name: c.name, ok: false, toolCount: 0, tools: [], error: 'spawn ENOENT' };
      const tools = c.name === 'notes' ? [tool('notes', 'search_notes', { readOnlyHint: true }), tool('notes', 'delete_note', { destructiveHint: true })] : [tool(c.name, 'ping')];
      return { name: c.name, ok: true, toolCount: tools.length, tools };
    });
  },
  async probe(c) { calls.push(['probe', c.name, c.oauth ?? null]); return c.name === 'broken' ? { ok: false, toolCount: 0, error: 'spawn ENOENT' } : { ok: true, toolCount: 2 }; },
  async login(c, onUrl) { calls.push(['login', c.name, c.oauth ?? null]); onUrl('https://linear.app/oauth?x=1'); signedIn = true; return { ok: true, toolCount: 1 }; },
  async disconnect(name) { calls.push(['disconnect', name]); },
};
const kept = new Map();
const secrets = { get: async (k) => kept.get(k) ?? null, set: async (k, v) => { kept.set(k, v); }, delete: async (k) => { kept.delete(k); } };
const ggFile = path.join(TMP, '.gg', 'mcp.json'), claudeFile = path.join(TMP, 'claude.json');
const mcp = createMcp({ secrets, manager: fake, paths: { gg: ggFile, 'claude-desktop': claudeFile } });

assert.deepEqual(mcp.status(), [], 'nothing saved yet');
assert.equal(mcp.liveText(), '');

// Adding: the key goes to the secret store, the file only says where it is.
await mcp.add({ name: 'notes', command: 'npx', args: ['-y', '@acme/notes-mcp'], secretEnv: { NOTES_TOKEN: 'tok-123456' } });
await flushWrites();
const saved = JSON.parse(fs.readFileSync(path.join(DIR, 'mcp.json'), 'utf8'));
assert.deepEqual(saved.mcpServers.notes, { command: 'npx', args: ['-y', '@acme/notes-mcp'], enabled: true, env: { NOTES_TOKEN: SECRET_MARK } });
assert.ok(!fs.readFileSync(path.join(DIR, 'mcp.json'), 'utf8').includes('tok-123456'), 'no secret in the file');
assert.deepEqual(calls.find((c) => c[0] === 'connect' && c[1] === 'notes')[2], { NOTES_TOKEN: 'tok-123456' }, 'the client gets the real key');
assert.deepEqual(mcp.status()[0], { name: 'notes', remote: false, where: 'npx -y @acme/notes-mcp', enabled: true, state: 'connected', toolCount: 2, error: null });
assert.equal(mcp.liveText(), '- notes: connected, 2 tools');

// Tools: names without the mcp__server__ prefix, with schema and hints; a query narrows them; calls reach the server.
const list = await mcp.tools('notes');
assert.deepEqual(list.map((t) => t.name), ['search_notes', 'delete_note']);
assert.deepEqual(list[0].annotations, { readOnlyHint: true });
assert.deepEqual((await mcp.tools('notes', 'search')).map((t) => t.name), ['search_notes']);
assert.equal(await (await mcp.tool('notes', 'search_notes')).execute({ q: 'x' }), 'ran search_notes {"q":"x"}');
await assert.rejects(mcp.tool('notes', 'nope'), /no tool called nope[^]*connection_tools/);
await assert.rejects(mcp.tools('ghost'), /No connection called ghost/);

// A remote one that needs sign-in: shown as such until login, which opens the browser and connects it.
await mcp.add({ name: 'linear', url: 'https://mcp.linear.app/mcp' });
assert.equal(mcp.status().find((s) => s.name === 'linear').state, 'needs-login');
assert.match(mcp.liveText(), /linear: needs sign-in/);
let opened = '';
await mcp.login('linear', (u) => { opened = u; });
assert.equal(opened, 'https://linear.app/oauth?x=1');
assert.equal(mcp.status().find((s) => s.name === 'linear').state, 'connected');
await assert.rejects(mcp.login('notes', () => {}), /runs on this computer/);

// Probing reports a failure without saving anything; unsafe servers are refused before anything runs.
assert.deepEqual(await mcp.probe({ name: 'broken', command: 'broken-mcp' }), { ok: false, toolCount: 0, error: 'spawn ENOENT', requiresAuth: false });
assert.equal(mcp.has('broken'), false);
await assert.rejects(mcp.probe({ name: 'evil', command: 'bash', args: ['-c', 'echo hi'] }), /can run anything/);
await assert.rejects(mcp.add({ name: 'bad name!', command: 'npx' }), /The name must be/);
assert.ok(!calls.some((c) => c[1] === 'evil'), 'never started');

// A key that's gone from the store: the server says what it needs instead of starting without it.
kept.clear();
const again = createMcp({ secrets, manager: fake, paths: { gg: ggFile, 'claude-desktop': claudeFile } });
await again.ready();
assert.equal(again.status().find((s) => s.name === 'notes').state, 'needs-key');
assert.match(again.liveText(), /notes: needs a key \(needs NOTES_TOKEN\)/);

// Off and on again; removing deletes its secrets and its entry.
await mcp.setEnabled('notes', false);
assert.equal(mcp.status().find((s) => s.name === 'notes').state, 'off');
assert.ok(calls.some((c) => c[0] === 'disconnect' && c[1] === 'notes'));
await mcp.add({ name: 'gh', url: 'https://api.example.com/mcp', secretHeaders: { Authorization: 'Bearer abc' } });
assert.equal(kept.size, 1);
assert.ok(await mcp.remove('gh'));
assert.equal(kept.size, 0, 'its secrets went too');
assert.equal(mcp.has('gh'), false);
assert.equal(await mcp.remove('gh'), false);

// Importing: what's in GG Coder's and Claude Desktop's lists (only files that exist).
assert.deepEqual(mcp.importable(), {});
fs.mkdirSync(path.dirname(ggFile), { recursive: true });
fs.writeFileSync(ggFile, JSON.stringify({ mcpServers: { github: { type: 'http', url: 'https://api.githubcopilot.com/mcp/', headers: { Authorization: 'Bearer x' } } } }));
fs.writeFileSync(claudeFile, JSON.stringify({ mcpServers: { files: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '~/Desktop'] }, 'bad name': { command: 'x' } } }));
const imp = mcp.importable();
assert.deepEqual(imp.gg.map((s) => [s.name, s.where, s.headers]), [['github', 'https://api.githubcopilot.com/mcp/', ['Authorization']]]);
assert.deepEqual(imp['claude-desktop'].map((s) => s.name), ['files'], 'names that would break tool names are left out');

// A pre-registered OAuth client (Gmail's MCP server needs one): the client ID and scopes are saved, the secret goes to
// the store and only its mark to the file; gg gets the real secret for connecting and for sign-in.
{
  const GMAIL = 'https://gmailmcp.googleapis.com/mcp/v1';
  const SCOPES = ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.compose'];
  const before = kept.size;
  signedIn = false;
  const r = await mcp.add({ name: 'linear-gmail', url: GMAIL, oauth: { clientId: 'cid.apps.googleusercontent.com', clientSecret: 'GOCSPX-shh', scope: SCOPES } });
  assert.equal(r.requiresAuth, true);
  await flushWrites();
  const text = fs.readFileSync(path.join(DIR, 'mcp.json'), 'utf8');
  assert.deepEqual(JSON.parse(text).mcpServers['linear-gmail'], { url: GMAIL, oauth: { clientId: 'cid.apps.googleusercontent.com', scope: SCOPES.join(' '), clientSecret: SECRET_MARK }, enabled: true });
  assert.ok(!text.includes('GOCSPX-shh'), 'no client secret in the file');
  assert.equal(kept.size, before + 1);
  assert.ok([...kept.values()].includes('GOCSPX-shh'), 'the client secret is in the store');
  const want = { clientId: 'cid.apps.googleusercontent.com', scope: SCOPES.join(' '), clientSecret: 'GOCSPX-shh' };
  assert.deepEqual(calls.findLast((c) => c[0] === 'connect' && c[1] === 'linear-gmail')[4], want, 'gg connects with the real secret');
  await mcp.login('linear-gmail', () => {});
  assert.deepEqual(calls.findLast((c) => c[0] === 'login')[2], want, 'and signs in with it');
  assert.equal(mcp.status().find((s) => s.name === 'linear-gmail').state, 'connected');

  // The secret gone from the store: it says so instead of signing in as a different (public) client.
  const saved = new Map(kept);
  kept.clear();
  const again2 = createMcp({ secrets, manager: fake, paths: { gg: ggFile, 'claude-desktop': claudeFile } });
  await again2.ready();
  assert.equal(again2.status().find((s) => s.name === 'linear-gmail').state, 'needs-key');
  assert.match(again2.liveText(), /linear-gmail: needs a key \(needs the OAuth client secret\)/);
  for (const [k, v] of saved) kept.set(k, v);

  // Removing deletes the client secret too.
  assert.ok(await mcp.remove('linear-gmail'));
  assert.ok(![...kept.values()].includes('GOCSPX-shh'), 'its client secret went too');

  // No secret: just the client ID and scope, nothing in the store.
  const n = kept.size;
  await mcp.add({ name: 'pub', url: 'https://pub.example/mcp', oauth: { clientId: 'pub-id', scope: 'a b a', callbackPort: 8080 } });
  await flushWrites();
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(DIR, 'mcp.json'), 'utf8')).mcpServers.pub.oauth, { clientId: 'pub-id', scope: 'a b', callbackPort: 8080 });
  assert.equal(kept.size, n);
  assert.ok(await mcp.remove('pub'));

  // What can't work is refused before anything is saved.
  await assert.rejects(mcp.add({ name: 'loc', command: 'npx', args: ['x'], oauth: { clientId: 'x' } }), /only for a remote server/);
  await assert.rejects(mcp.add({ name: 'nosid', url: 'https://x.example/mcp', oauth: { clientSecret: 's' } }), /needs its client ID/);
  await assert.rejects(mcp.add({ name: 'port', url: 'https://x.example/mcp', oauth: { clientId: 'x', callbackPort: 70000 } }), /callback port/);
  assert.ok(!mcp.has('loc') && !mcp.has('nosid') && !mcp.has('port'));
  assert.equal(oauthEntry({}), null);
  assert.deepEqual(oauthEntry({ scope: ' x  y ' }), { scope: 'x y' });

  // Probing passes the client along (with the real secret) and saves nothing.
  await mcp.probe({ name: 'probe-g', url: GMAIL, oauth: { clientId: 'cid', clientSecret: 'p-shh', scope: SCOPES } });
  assert.deepEqual(calls.findLast((c) => c[0] === 'probe')[2], { clientId: 'cid', scope: SCOPES.join(' '), clientSecret: 'p-shh' });
  assert.ok(![...kept.values()].includes('p-shh'));
  console.log('mcp oauth client ok');
}

// Helpers.
assert.deepEqual(toConfig('x', { type: 'sse', url: 'https://a.test/sse', enabled: false }), { name: 'x', url: 'https://a.test/sse', transport: 'sse', enabled: false });
assert.equal(whereOf({ command: 'uvx', args: ['mcp-server-time'] }), 'uvx mcp-server-time');
assert.match(importPaths({ home: '/Users/ken', platform: 'darwin' })['claude-desktop'].replaceAll('\\', '/'), /Library\/Application Support\/Claude\/claude_desktop_config\.json$/);
assert.equal(importPaths({ home: 'C:\\Users\\ken', platform: 'win32', env: { APPDATA: 'C:\\Users\\ken\\AppData\\Roaming' } })['claude-desktop'], path.join('C:\\Users\\ken\\AppData\\Roaming', 'Claude', 'claude_desktop_config.json'));
console.log('mcp ok');

// The chat's tools: adding always asks (even with Allow prompts skipped) and takes keys in masked asks; calls run
// read-only tools straight away and ask for the rest, destructive ones even with Allow prompts skipped.
{
  const { createMcpTools } = await import('../mcp.mjs');
  const { checkMcpCall, isYes } = await import('../safety.mjs');
  const asked = [];
  let answers = [];
  const ask = async (o) => { asked.push(o); return answers.shift() ?? null; };
  let skip = true;
  const m = createMcp({ secrets, manager: fake, paths: { gg: ggFile, 'claude-desktop': claudeFile } });
  const opened = [];
  const T = Object.fromEntries(createMcpTools({ mcp: m, ask, isYes, skipAllow: () => skip, openUrl: (u) => opened.push(u), userName: 'Ken', checkCall: checkMcpCall }).map((t) => [t.name, t]));
  assert.deepEqual(Object.keys(T), ['add_connection', 'remove_connection', 'connection_tools', 'use_connection']);

  // Said no: nothing is asked for, nothing saved.
  answers = [null];
  await assert.rejects(T.add_connection.execute({ name: 'notes2', command: 'npx', args: ['-y', '@acme/notes-mcp'], env_keys: ['NOTES_TOKEN'] }), /Ken said no/);
  assert.equal(asked.length, 1, 'asked even with Allow prompts skipped');
  assert.match(asked[0].placeholder, /^Connect notes2\? Run npx -y @acme\/notes-mcp$/);
  assert.equal(m.has('notes2'), false);

  // Yes, then the key in a masked ask: saved to the store, never in the reply.
  asked.length = 0; answers = ['yes', 'tok-999'];
  const out = await T.add_connection.execute({ name: 'notes', command: 'npx', args: ['-y', '@acme/notes-mcp'], env_keys: ['NOTES_TOKEN'] }).catch((e) => e.message);
  assert.match(out, /already a connection called notes/, 'names are unique');
  answers = ['yes', 'tok-999'];
  const added = await T.add_connection.execute({ name: 'notes3', command: 'npx', args: ['-y', '@acme/notes-mcp'], env_keys: ['NOTES_TOKEN'] });
  assert.match(added, /^Connected notes3: 1 tool\./);
  assert.equal(asked.at(-1).mask, true, 'the key is asked for masked');
  assert.match(asked.at(-1).prompt, /Paste the NOTES_TOKEN for notes3/);
  assert.ok(!added.includes('tok-999') && [...kept.values()].includes('tok-999'), 'kept in the store, not in the reply');

  // No key given: not added.
  answers = ['yes', ''];
  await assert.rejects(T.add_connection.execute({ name: 'notes4', command: 'npx', args: ['x'], env_keys: ['K'] }), /didn't give the K/);
  assert.equal(m.has('notes4'), false);

  // A server run on this computer is a command: not with commands switched off (a remote one is fine).
  const off = Object.fromEntries(createMcpTools({ mcp: m, ask, isYes, allowActions: () => false, userName: 'Ken', checkCall: checkMcpCall }).map((t) => [t.name, t]));
  await assert.rejects(off.add_connection.execute({ name: 'local1', command: 'npx', args: ['x'] }), /commands are switched off/);

  // Blocked ones never ask.
  asked.length = 0;
  await assert.rejects(T.add_connection.execute({ name: 'sh', command: 'sh', args: ['-c', 'echo'] }), /Blocked for safety/);
  assert.equal(asked.length, 0);

  // A server that needs sign-in: the browser opens straight after it's added.
  signedIn = false; answers = ['yes'];
  assert.match(await T.add_connection.execute({ name: 'linear2', url: 'https://mcp.linear.app/mcp' }), /^Connected linear2/);
  assert.deepEqual(opened, ['https://linear.app/oauth?x=1'], 'sign-in opened in the browser');

  // Gmail-style: a pre-registered OAuth client. The client ID is asked plainly, the secret masked; neither is in the
  // call or the reply; the secret goes to the store and sign-in opens with the client.
  {
    signedIn = false; asked.length = 0; opened.length = 0;
    const SCOPES = ['https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.compose'];
    answers = ['yes', 'cid-123.apps.googleusercontent.com', 'GOCSPX-tool-secret'];
    const res = await T.add_connection.execute({ name: 'linear-mail', url: 'https://gmailmcp.googleapis.com/mcp/v1', oauth_client: true, oauth_client_secret: true, oauth_scopes: SCOPES });
    assert.match(res, /^Connected linear-mail/);
    assert.equal(asked.length, 3, 'connect?, the client ID, the client secret');
    assert.match(asked[1].prompt, /Paste the OAuth client ID for linear-mail/);
    assert.ok(!asked[1].mask, 'the client ID isn\'t masked');
    assert.match(asked[2].prompt, /Paste the OAuth client secret for linear-mail/);
    assert.equal(asked[2].mask, true, 'the client secret is masked');
    assert.ok(!res.includes('GOCSPX-tool-secret'));
    assert.ok([...kept.values()].includes('GOCSPX-tool-secret'), 'the secret is in the store');
    assert.ok(!fs.readFileSync(path.join(DIR, 'mcp.json'), 'utf8').includes('GOCSPX-tool-secret'), 'not in the file');
    assert.deepEqual(calls.findLast((c) => c[0] === 'login')[2], { clientId: 'cid-123.apps.googleusercontent.com', scope: SCOPES.join(' '), clientSecret: 'GOCSPX-tool-secret' });
    assert.equal(opened.length, 1, 'sign-in opened');

    // A client ID already given isn't asked again; no secret means no masked ask.
    asked.length = 0; answers = ['yes'];
    await T.add_connection.execute({ name: 'linear-pub', url: 'https://pub.example/mcp', oauth_client_id: 'pub-id', oauth_scopes: ['s1'] });
    assert.equal(asked.length, 1);
    // No client ID given when one's needed: not added.
    answers = ['yes', ''];
    await assert.rejects(T.add_connection.execute({ name: 'nocid', url: 'https://x.example/mcp', oauth_client: true }), /didn't give the OAuth client ID/);
    assert.equal(m.has('nocid'), false);
    // An OAuth client is only for a remote server, and nothing is asked first.
    asked.length = 0;
    await assert.rejects(T.add_connection.execute({ name: 'loc2', command: 'npx', args: ['x'], oauth_client: true }), /only for a remote server/);
    assert.equal(asked.length, 0);
  }

  // A server that lets anyone connect (Gmail's): with an OAuth client, sign-in still opens straight after adding.
  {
    signedIn = false; opened.length = 0; asked.length = 0;
    answers = ['yes', 'GOCSPX-open-secret'];
    const res = await T.add_connection.execute({ name: 'open-mail', url: 'https://gmailmcp.googleapis.com/mcp/v1', oauth_client_id: 'cid-open', oauth_client_secret: true, oauth_scopes: ['s1'] });
    assert.match(res, /^Connected open-mail/);
    assert.equal(opened.length, 1, 'sign-in opened even though connecting worked');
  }
  // Signed out again (say the token lapsed): a refused call says so, and the panel offers Sign in.
  {
    signedIn = false;
    await m.setEnabled('open-mail', true);
    assert.equal(m.status().find((s) => s.name === 'open-mail').state, 'connected', 'looks connected: the server let us in');
    await assert.rejects(T.use_connection.execute({ server: 'open-mail', tool: 'read_mail', args: '{}' }), /open-mail isn't signed in[^]*Connections tab \(Sign in\)/);
    assert.equal(m.status().find((s) => s.name === 'open-mail').state, 'needs-login', 'now offers Sign in');
    assert.match(m.liveText(), /open-mail: needs sign-in/);
    assert.ok((await m.tools('open-mail')).length, 'its tools stay listed');
    await m.login('open-mail', () => {});
    assert.equal(m.status().find((s) => s.name === 'open-mail').state, 'connected', 'signing in clears it');
  }

  // Import: lists first, then copies one, its header kept as a secret.
  const listed = await T.add_connection.execute({ import_from: 'gg' });
  assert.match(listed, /- github: https:\/\/api\.githubcopilot\.com\/mcp\/ \(keys: Authorization\)/);
  answers = ['yes'];
  assert.match(await T.add_connection.execute({ import_from: 'gg', name: 'github' }), /Connected github/);
  assert.ok(!fs.readFileSync(path.join(DIR, 'mcp.json'), 'utf8').includes('Bearer x'), 'the imported header is a secret');

  // Tools and calls.
  await m.add({ name: 'notes', command: 'npx', args: ['-y', '@acme/notes-mcp'] });
  assert.match(await T.connection_tools.execute({ server: 'notes' }), /- search_notes \[read-only\]: search_notes things\n {2}args: \{"type":"object"\}/);
  asked.length = 0;
  assert.equal(await T.use_connection.execute({ server: 'notes', tool: 'search_notes', args: '{"q":"a"}' }), 'ran search_notes {"q":"a"}');
  assert.equal(asked.length, 0, 'read-only: no ask');
  answers = [null];
  await assert.rejects(T.use_connection.execute({ server: 'notes', tool: 'delete_note', args: '{}' }), /Ken said no/);
  assert.equal(asked.length, 1, 'destructive: asked even with Allow prompts skipped');
  await assert.rejects(T.use_connection.execute({ server: 'notes', tool: 'search_notes', args: '[1]' }), /JSON object/);
  await assert.rejects(T.use_connection.execute({ server: 'notes', tool: 'search_notes', args: 'nope' }), /JSON object/);

  // Always allow for one connection: its ordinary tools run without the bubble, and another connection still asks.
  {
    asked.length = 0;
    const trusted = Object.fromEntries(createMcpTools({ mcp: m, ask, isYes, skipAllow: () => false, trusted: (s) => s === 'linear', userName: 'Ken', checkCall: checkMcpCall }).map((t) => [t.name, t]));
    assert.equal(await trusted.use_connection.execute({ server: 'linear', tool: 'ping', args: '{}' }), 'ran ping {}');
    assert.equal(asked.length, 0, 'trusted connection: no ask');
    answers = [null];
    await assert.rejects(trusted.use_connection.execute({ server: 'notes', tool: 'delete_note', args: '{}' }), /Ken said no/);
    assert.equal(asked.length, 1, 'the other connection still asks');
  }
  // Always allow never covers a tool that deletes, sends or pays: that one still asks.
  {
    asked.length = 0;
    const all = Object.fromEntries(createMcpTools({ mcp: m, ask, isYes, skipAllow: () => false, trusted: () => true, userName: 'Ken', checkCall: checkMcpCall }).map((t) => [t.name, t]));
    answers = [null];
    await assert.rejects(all.use_connection.execute({ server: 'notes', tool: 'delete_note', args: '{}' }), /Ken said no/);
    assert.equal(asked.length, 1, 'a destructive tool asks even on an always-allowed connection');
  }

  // Removing asks (skippable), then deletes.
  skip = false; answers = ['yes'];
  assert.equal(await T.remove_connection.execute({ name: 'notes3' }), 'Removed notes3.');
  assert.equal(m.has('notes3'), false);
  console.log('mcp tools ok');
}
