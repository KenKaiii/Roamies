// SPDX-License-Identifier: AGPL-3.0-only
// P4 crypto: AES-256-GCM + scrypt envelope, wrong-passphrase and tamper
// failures, encrypted memory-file helpers. Run: node test/adv-crypto.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ALG,
  decryptJSON,
  decryptMemoryFile,
  decryptMemoryFileSync,
  deriveKey,
  ENVELOPE_VERSION,
  encryptJSON,
  encryptMemoryFile,
  encryptMemoryFileSync,
  KDF,
} from '../adv-crypto.mjs';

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
const rejects = async (fn, re, m) => {
  checks += 1;
  await assert.rejects(fn, re, m);
};

const PASS = 'mera-gupt-passphrase-123';
const value = { version: 1, facts: [{ id: 'mem_1', text: 'Kal video upload karna hai', tags: ['youtube'] }], n: 42, flag: true, nil: null };

// --- round-trip + envelope shape ---
const env = encryptJSON(value, PASS);
eq(env.version, ENVELOPE_VERSION);
eq(env.alg, 'aes-256-gcm');
eq(env.alg, ALG);
eq(env.kdf, 'scrypt');
eq(env.kdf, KDF);
ok(env.kdfParams.N >= 16384 && env.kdfParams.r >= 8, 'scrypt cost is real');
eq(Buffer.from(env.salt, 'base64').length, 16, 'salt is 16 bytes in envelope');
eq(Buffer.from(env.iv, 'base64').length, 12, 'iv is 12 bytes in envelope');
eq(Buffer.from(env.tag, 'base64').length, 16, 'gcm tag is 16 bytes');
ok(!JSON.stringify(env).includes('Kal video'), 'plaintext is not visible in envelope');
ok(!JSON.stringify(env).includes(PASS), 'passphrase is not in envelope');
deep(decryptJSON(env, PASS), value, 'round-trip object');
deep(decryptJSON(JSON.stringify(env), PASS), value, 'round-trip via JSON string');
eq(decryptJSON(encryptJSON('sirf ek string', PASS), PASS), 'sirf ek string', 'round-trip string');
eq(decryptJSON(encryptJSON(123, PASS), PASS), 123, 'round-trip number');
eq(decryptJSON(encryptJSON(null, PASS), PASS), null, 'round-trip null');
deep(decryptJSON(encryptJSON([1, 'do', { teen: 3 }], PASS), PASS), [1, 'do', { teen: 3 }], 'round-trip array');
// unicode passphrase + value
deep(decryptJSON(encryptJSON({ text: 'याद रखना' }, 'पासवर्ड-गुप्त'), 'पासवर्ड-गुप्त'), { text: 'याद रखना' }, 'devanagari round-trip');

// --- randomness: same input, different envelope ---
const env2 = encryptJSON(value, PASS);
ok(env.salt !== env2.salt, 'fresh salt every time');
ok(env.iv !== env2.iv, 'fresh iv every time');
ok(env.data !== env2.data, 'ciphertext differs every time');
deep(decryptJSON(env2, PASS), value, 'second envelope also decrypts');

// --- wrong passphrase / tampering all throw, never return garbage ---
throws(() => decryptJSON(env, 'galat-passphrase'), /wrong passphrase or corrupted/, 'wrong passphrase throws');
throws(() => decryptJSON(env, PASS + 'x'), /wrong passphrase or corrupted/, 'near-miss passphrase throws');
throws(() => decryptJSON(env, ''), TypeError, 'empty passphrase throws');
throws(() => encryptJSON(value, ''), TypeError, 'encrypt needs a passphrase');
throws(() => encryptJSON(value, 12345), TypeError, 'passphrase must be a string');
const flip = (b64) => {
  const b = Buffer.from(b64, 'base64');
  b[0] ^= 1;
  return b.toString('base64');
};
throws(() => decryptJSON({ ...env, data: flip(env.data) }, PASS), /wrong passphrase or corrupted/, 'tampered ciphertext throws');
throws(() => decryptJSON({ ...env, tag: flip(env.tag) }, PASS), /wrong passphrase or corrupted/, 'tampered tag throws');
throws(() => decryptJSON({ ...env, iv: flip(env.iv) }, PASS), /wrong passphrase or corrupted/, 'tampered iv throws');
throws(() => decryptJSON({ ...env, salt: flip(env.salt) }, PASS), /wrong passphrase or corrupted/, 'tampered salt throws');

// --- malformed envelopes ---
throws(() => decryptJSON(null, PASS), /not an encryption envelope/);
throws(() => decryptJSON({ ...env, version: 99 }, PASS), /unsupported envelope version/);
throws(() => decryptJSON({ ...env, alg: 'aes-128-cbc' }, PASS), /unsupported envelope alg/);
throws(() => decryptJSON({ ...env, kdf: 'pbkdf2' }, PASS), /unsupported envelope kdf/);
throws(() => decryptJSON({ ...env, salt: '' }, PASS), /missing salt/);
throws(() => decryptJSON({ ...env, iv: Buffer.alloc(4).toString('base64') }, PASS), /wrong length/);
throws(() => decryptJSON({ ...env, kdfParams: { N: 3, r: 8, p: 1 } }, PASS), /unsupported scrypt/, 'non-power-of-two N rejected');
throws(() => decryptJSON({ ...env, kdfParams: { N: 1 << 30, r: 8, p: 1 } }, PASS), /unsupported scrypt/, 'absurd N rejected (no DoS)');
throws(() => encryptJSON(value, PASS, { scrypt: { N: 1000, r: 8, p: 1 } }), /unsupported scrypt/);

// --- deriveKey ---
const salt = Buffer.alloc(16, 7);
eq(deriveKey(PASS, salt).length, 32, 'derived key is 256-bit');
ok(deriveKey(PASS, salt).equals(deriveKey(PASS, salt)), 'derivation is deterministic');
ok(!deriveKey(PASS, salt).equals(deriveKey('dusra-pass', salt)), 'different passphrase, different key');
ok(!deriveKey(PASS, salt).equals(deriveKey(PASS, Buffer.alloc(16, 8))), 'different salt, different key');
throws(() => deriveKey(PASS, Buffer.alloc(4)), TypeError, 'short salt rejected');

// --- file helpers ---
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'roamies-adv-crypto-'));
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }));
const file = path.join(TMP, 'nested', 'memory.enc.json');
const written = await encryptMemoryFile(file, value, PASS);
ok(fs.existsSync(file), 'encrypted file written (parent dirs created)');
if (process.platform !== 'win32') eq((fs.statSync(file).mode & 0o777).toString(8), '600', 'file is private 0600');
eq(
  fs.readdirSync(path.dirname(file)).some((n) => n.endsWith('.tmp')),
  false,
  'no temp leftovers',
);
ok(!fs.readFileSync(file, 'utf8').includes('Kal video'), 'file on disk holds no plaintext');
deep(JSON.parse(fs.readFileSync(file, 'utf8')), written, 'returned envelope matches file');
deep(await decryptMemoryFile(file, PASS), value, 'decryptMemoryFile round-trip');
await rejects(() => decryptMemoryFile(file, 'galat'), /wrong passphrase or corrupted/, 'file + wrong passphrase rejects');
await rejects(() => decryptMemoryFile(path.join(TMP, 'missing.json'), PASS), /ENOENT/, 'missing file rejects');
// overwrite replaces cleanly
await encryptMemoryFile(file, { updated: true }, PASS);
deep(await decryptMemoryFile(file, PASS), { updated: true }, 'overwrite works');
// sync twins
const syncFile = path.join(TMP, 'memory-sync.enc.json');
encryptMemoryFileSync(syncFile, value, PASS);
deep(decryptMemoryFileSync(syncFile, PASS), value, 'sync helpers round-trip');
throws(() => decryptMemoryFileSync(syncFile, 'galat'), /wrong passphrase or corrupted/);
throws(() => encryptMemoryFileSync('', value, PASS), TypeError, 'empty path rejected');

console.log(`adv-crypto: ${checks} checks passed`);
