// Models an added server serves but leaves out of its /models list, typed by name on its row (#273). Run: npm test
import assert from 'node:assert/strict';
import http from 'node:http';
import { getAuthStorageKeys, getModel, getModelsForProvider, getSupportedThinkingLevels } from '@kenkaiiii/gg-core';
import { explain } from '../errors.mjs';
import {
  MAX_ADDED, MIN_CONTEXT, addedModels, addedNote, connectLocal, forgetLocal, serverList, setAddedModels, syncLocal, toggleLocalThinking, withAdded,
} from '../local.mjs';

// The names typed: split at commas, spaces or new lines, each once, in the order typed.
assert.deepEqual(addedModels('glm-4.5-flash'), { models: ['glm-4.5-flash'] });
assert.deepEqual(addedModels(' glm-4.5-flash,  glm-4-32b\nQwen/Qwen3-8B qwen3:8b , glm-4.5-flash '), { models: ['glm-4.5-flash', 'glm-4-32b', 'Qwen/Qwen3-8B', 'qwen3:8b'] });
assert.deepEqual(addedModels(''), { models: [] });
assert.deepEqual(addedModels(' , \n'), { models: [] });
assert.deepEqual(addedModels(undefined), { models: [] });
assert.match(addedModels('x'.repeat(201)).error, /too long/);
assert.equal(addedModels(Array.from({ length: MAX_ADDED }, (_, i) => `m${i}`).join(',')).models.length, MAX_ADDED);
assert.match(addedModels(Array.from({ length: MAX_ADDED + 1 }, (_, i) => `m${i}`).join(',')).error, new RegExp(`up to ${MAX_ADDED}`));

// Saved on the server in config.localServers, in place of the ones before; an empty field takes the list away.
const saved = [
  { id: 'zai', label: 'Z.AI', baseUrl: 'https://api.z.ai/api/paas/v4', images: false },
  { id: 'gpu-box', label: 'GPU box', baseUrl: 'http://10.0.0.5:8000/v1', images: true },
];
assert.deepEqual(setAddedModels(saved, 'zai', 'glm-4.5-flash, glm-4-32b'), { models: ['glm-4.5-flash', 'glm-4-32b'] });
assert.deepEqual(saved[0].models, ['glm-4.5-flash', 'glm-4-32b']);
assert.deepEqual(setAddedModels(saved, 'zai', 'glm-4.5-flash'), { models: ['glm-4.5-flash'] });
assert.deepEqual(saved[0].models, ['glm-4.5-flash']);
setAddedModels(saved, 'gpu-box', 'vision-preview');
setAddedModels(saved, 'gpu-box', '  ');
assert.equal('models' in saved[1], false, 'saving it empty takes the list out');
assert.match(setAddedModels(saved, 'ollama', 'x').error, /isn't on the list/, "Ollama and LM Studio aren't added servers");
assert.match(setAddedModels(saved, 'gone', 'x').error, /isn't on the list/);
assert.match(setAddedModels(saved, 'zai', 'x'.repeat(300)).error, /too long/);
assert.deepEqual(saved[0].models, ['glm-4.5-flash'], 'a bad entry leaves the saved list alone');
assert.match(setAddedModels(undefined, 'zai', 'x').error, /isn't on the list/);

// The server list carries them (only strings); a server without any has no models field, as before.
const zai = serverList(JSON.parse(JSON.stringify(saved))).find((s) => s.id === 'zai');
assert.deepEqual(zai.models, ['glm-4.5-flash']);
assert.equal('models' in serverList(saved).find((s) => s.id === 'gpu-box'), false);
assert.deepEqual(serverList([{ ...saved[0], models: ['ok', 7, null, '', 'fine'] }]).at(-1).models, ['ok', 'fine']);

// What Z.AI lists (13 models) leaves out glm-4.5-flash, which it serves all the same.
const LISTED = ['glm-4.5', 'glm-4.5-air', 'glm-4.6', 'glm-4.7', 'glm-5', 'glm-5-turbo', 'glm-5.1', 'glm-5.2', 'glm-5.3', 'glm-5.3-flash', 'glm-5.3-flashx', 'glm-5.3-flashx-legal', 'glm-5.4'];
const model = (rawId, o = {}) => ({ rawId, endpointId: 'zai', contextWindow: 4096, contextWindowKnown: false, supportsTools: true, supportsImages: false, supportsThinking: false, ...o });
const answer = (endpoint) => ({ endpoint, reachable: true, models: LISTED.map((id) => model(id)) });

// withAdded: the typed names that weren't listed join the answer; listed ones aren't doubled; a server that didn't answer stays down.
const merged = withAdded(answer(zai), zai);
assert.deepEqual(merged.models.map((m) => m.rawId), [...LISTED, 'glm-4.5-flash']);
assert.deepEqual(merged.models.at(-1), model('glm-4.5-flash'));
assert.deepEqual(withAdded(answer(zai), { ...zai, models: ['glm-4.6', 'glm-4.5-flash', 'glm-4.5-flash'] }).models.map((m) => m.rawId).filter((id) => id === 'glm-4.6' || id === 'glm-4.5-flash'), ['glm-4.6', 'glm-4.5-flash'], 'each model once');
const plain = answer(zai);
assert.equal(withAdded(plain, { ...zai, models: undefined }), plain, 'nothing added: the answer is untouched');
assert.equal(withAdded(plain, { ...zai, models: ['glm-4.6'] }), plain, 'only listed names: the answer is untouched');
const down = { endpoint: zai, reachable: false, reason: 'Not running', models: [] };
assert.equal(withAdded(down, zai), down);
const box = serverList([{ ...saved[1], models: ['vision-preview'] }]).at(-1);
assert.equal(withAdded({ endpoint: box, reachable: true, models: [] }, box).models[0].supportsImages, true, '"Its models can see images" covers the typed ones too');

// Connecting: the typed model is registered with the listed ones, runs on the server's saved key, and gets Roamies'
// minimum window like the server's other models that don't say theirs.
const auth = { getCredentials: async () => ({ accessToken: 'sk-zai' }), hasCredentials: async () => true, setLocalEndpoint: async () => {} };
const asked = [];
const fake = async (endpoint) => { asked.push([endpoint.id, endpoint.apiKey]); return answer(endpoint); };
const r = await connectLocal(auth, zai, { probe: fake });
assert.equal(r.ok, true);
assert.equal(r.all, 14, 'the typed model counts as one of its models');
assert.equal(r.text, 14, "none marked as seeing images: all of them are for subagents, the typed one too");
assert.deepEqual(asked.at(-1), ['zai', 'sk-zai']);
const flash = getModel('local/zai/glm-4.5-flash');
assert.ok(flash, 'glm-4.5-flash can be picked');
assert.equal(flash.name, 'glm-4.5-flash (Z.AI)');
assert.equal(flash.provider, 'local');
assert.equal(flash.contextWindow, MIN_CONTEXT);
assert.deepEqual(getAuthStorageKeys('local', 'local/zai/glm-4.5-flash'), ['local:zai']);
assert.equal(getModelsForProvider('local').length, 14);

// Effort can be turned on for it like any model on an added server (#248).
assert.equal(toggleLocalThinking(saved, 'local/zai/glm-4.5-flash'), true);
assert.deepEqual(getSupportedThinkingLevels('local', 'local/zai/glm-4.5-flash'), ['low', 'medium', 'high']);
assert.deepEqual(saved[0].thinkingModels, ['local/zai/glm-4.5-flash']);
assert.equal(toggleLocalThinking(saved, 'local/zai/glm-4.5-flash'), true);
delete saved[0].thinkingModels;

// After a restart (the config read back from disk), syncing keeps it in the menu; taking it out of the field removes it.
await syncLocal(auth, serverList(JSON.parse(JSON.stringify(saved))), { probe: fake });
assert.ok(getModel('local/zai/glm-4.5-flash'), 'still there after a restart');
setAddedModels(saved, 'zai', '');
await connectLocal(auth, serverList(saved).find((s) => s.id === 'zai'), { probe: fake });
assert.equal(getModel('local/zai/glm-4.5-flash'), undefined, 'gone once taken out');
assert.equal(getModelsForProvider('local').length, 13, "the server's listed models are as before");
forgetLocal('zai');

// The real probe (gg-core) against a stand-in OpenAI-compatible server whose /models leaves a model out.
const hits = [];
const server = http.createServer((req, res) => {
  hits.push(`${req.method} ${req.url} ${req.headers.authorization ?? ''}`);
  if (req.url === '/v1/models') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ object: 'list', data: [{ id: 'listed-model', object: 'model' }] })); }
  res.writeHead(404); res.end();
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const url = `http://127.0.0.1:${server.address().port}/v1`;
const mine = [{ id: 'stand-in', label: 'Stand-in', baseUrl: url, images: true, models: ['unlisted-model'] }];
const real = await connectLocal(auth, serverList(mine).at(-1));
assert.equal(real.ok, true);
assert.deepEqual(real.models.map((m) => m.id), ['local/stand-in/listed-model', 'local/stand-in/unlisted-model']);
assert.ok(hits.some((h) => h.startsWith('GET /v1/models Bearer sk-zai')), 'the saved key went with the list request');
// A server whose list works and has nothing added is unchanged by this.
const before = await connectLocal(auth, serverList([{ ...mine[0], models: undefined }]).at(-1));
assert.deepEqual(before.models.map((m) => m.id), ['local/stand-in/listed-model']);
assert.equal(getModel('local/stand-in/unlisted-model'), undefined);
// The list request failing still means the server is down, typed models or not.
server.close();
await new Promise((ok) => server.on('close', ok));
const gone = await connectLocal(auth, serverList(mine).at(-1));
assert.equal(gone.ok, false);
assert.deepEqual(gone.models, []);
forgetLocal('stand-in');

// A typed name the server turns down: the error is recognised (Z.AI's own words included) and says which model and where to fix it.
const ZAI_400 = new Error('400 Unknown Model, please check the model code.');
for (const e of [ZAI_400, new Error('400 Model Not Exist'), new Error('glm-4.5-flsh is not a valid model ID'), new Error('Invalid model: glm-x'),
  new Error('The model `glm-x` does not exist or you do not have access to it.'), new Error('404 model "glm-x" not found, try pulling it first')]) {
  assert.equal(explain('reply', e, { who: 'Local models' }).code, 'E26', e.message);
}
for (const e of [new Error('400 Invalid request: messages must not be empty'), new Error('unknown error'), new Error('400 invalid model output format')]) {
  assert.notEqual(explain('reply', e).code, 'E26', `${e.message} isn't about a missing model`);
}
const zaiNow = serverList([{ ...saved[0], models: ['glm-4.5-flsh'] }]).at(-1);
assert.equal(addedNote(zaiNow, 'local/zai/glm-4.5-flsh', 'the panel'),
  "Z.AI says it doesn't have glm-4.5-flsh, a model you added by name. Check the name under Z.AI on the Model page in the panel.");
assert.equal(addedNote(zaiNow, 'local/zai/glm-4.6'), '', 'a model it listed gets the usual line');
assert.equal(addedNote(serverList([]).at(0), 'local/ollama/glm-4.5-flsh'), '', 'only added servers');
assert.equal(addedNote(undefined, 'local/zai/glm-4.5-flsh'), '');
assert.equal(addedNote(zaiNow, undefined), '');

console.log('unlisted: ok');
