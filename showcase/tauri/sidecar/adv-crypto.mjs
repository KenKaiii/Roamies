// SPDX-License-Identifier: AGPL-3.0-only
// Roamies Advanced (P4): passphrase encryption for the memory file.
// AES-256-GCM with a scrypt-derived key, mirroring sync.mjs parameters.
// The envelope carries its own random salt + IV, so encrypting the same
// value twice never produces the same envelope, and a wrong passphrase
// (or any tampering) fails GCM authentication instead of returning garbage.
// The passphrase itself is never stored, logged or written anywhere.
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

export const ENVELOPE_VERSION = 1;
export const ALG = 'aes-256-gcm';
export const KDF = 'scrypt';
const AAD = Buffer.from('roamies-adv-memory-v1');
const KEY_LEN = 32;
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
// Same cost as sync.mjs: roughly a tenth of a second per derivation.
export const DEFAULT_SCRYPT = Object.freeze({ N: 1 << 15, r: 8, p: 1 });

function checkPassphrase(passphrase) {
  if (typeof passphrase !== 'string' || !passphrase) {
    throw new TypeError('passphrase must be a non-empty string');
  }
  return passphrase.normalize('NFC');
}

// Bounds so a hostile/corrupt envelope cannot make decrypt burn unbounded
// CPU or memory through absurd scrypt parameters.
function checkScryptParams(params) {
  const { N, r, p } = params ?? {};
  const ok =
    Number.isInteger(N) &&
    N >= 1024 &&
    N <= 1 << 20 &&
    (N & (N - 1)) === 0 &&
    Number.isInteger(r) &&
    r >= 1 &&
    r <= 32 &&
    Number.isInteger(p) &&
    p >= 1 &&
    p <= 16 &&
    N * r * p <= 1 << 22;
  if (!ok) throw new Error('unsupported scrypt parameters in envelope');
  return { N, r, p };
}

/** Derives the 32-byte AES key from a passphrase and salt (Buffer). */
export function deriveKey(passphrase, salt, params = DEFAULT_SCRYPT) {
  if (!Buffer.isBuffer(salt) || salt.length < SALT_LEN) {
    throw new TypeError(`salt must be a Buffer of at least ${SALT_LEN} bytes`);
  }
  const { N, r, p } = checkScryptParams(params);
  return scryptSync(checkPassphrase(passphrase), salt, KEY_LEN, {
    N,
    r,
    p,
    maxmem: 128 * N * r + 64 * 1024 * 1024,
  });
}

/**
 * Encrypts any JSON-serialisable value.
 * Returns an envelope { version, alg, kdf, kdfParams, salt, iv, tag, data }
 * with salt/iv/tag/data base64 — safe to JSON.stringify and store anywhere.
 */
export function encryptJSON(value, passphrase, { scrypt = DEFAULT_SCRYPT } = {}) {
  const params = checkScryptParams(scrypt);
  const salt = randomBytes(SALT_LEN);
  const iv = randomBytes(IV_LEN);
  const key = deriveKey(passphrase, salt, params);
  const cipher = createCipheriv(ALG, key, iv);
  cipher.setAAD(AAD);
  const data = Buffer.concat([cipher.update(JSON.stringify(value) ?? 'null', 'utf8'), cipher.final()]);
  return {
    version: ENVELOPE_VERSION,
    alg: ALG,
    kdf: KDF,
    kdfParams: params,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  };
}

function b64Field(envelope, field, expectedLen) {
  const v = envelope[field];
  if (typeof v !== 'string' || !v) throw new Error(`envelope is missing ${field}`);
  const buf = Buffer.from(v, 'base64');
  if (expectedLen !== undefined && buf.length !== expectedLen) {
    throw new Error(`envelope ${field} has the wrong length`);
  }
  if (field === 'salt' && buf.length < SALT_LEN) throw new Error('envelope salt is too short');
  return buf;
}

/**
 * Decrypts an envelope from encryptJSON (object or its JSON string).
 * Throws on a wrong passphrase, tampered data, or a malformed envelope.
 */
export function decryptJSON(envelope, passphrase) {
  const env = typeof envelope === 'string' ? JSON.parse(envelope) : envelope;
  if (!env || typeof env !== 'object' || Array.isArray(env)) throw new Error('not an encryption envelope');
  if (env.version !== ENVELOPE_VERSION) throw new Error(`unsupported envelope version: ${env.version}`);
  if (env.alg !== ALG) throw new Error(`unsupported envelope alg: ${env.alg}`);
  if (env.kdf !== KDF) throw new Error(`unsupported envelope kdf: ${env.kdf}`);
  const params = checkScryptParams(env.kdfParams);
  const salt = b64Field(env, 'salt');
  const iv = b64Field(env, 'iv', IV_LEN);
  const tag = b64Field(env, 'tag', TAG_LEN);
  const data = b64Field(env, 'data');
  const key = deriveKey(passphrase, salt, params);
  const decipher = createDecipheriv(ALG, key, iv);
  decipher.setAAD(AAD);
  decipher.setAuthTag(tag);
  let plain;
  try {
    plain = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('decryption failed: wrong passphrase or corrupted data');
  }
  return JSON.parse(plain);
}

// ---------- memory file helpers ----------
// Atomic write (temp file + rename), private 0600, like store.mjs.

function checkFilePath(filePath) {
  if (typeof filePath !== 'string' || !filePath) throw new TypeError('filePath must be a non-empty string');
  return filePath;
}

/** Encrypts `value` and writes the envelope JSON to filePath. Returns the envelope. */
export async function encryptMemoryFile(filePath, value, passphrase, options = {}) {
  checkFilePath(filePath);
  const envelope = encryptJSON(value, passphrase, options);
  await fs.mkdir(path.dirname(path.resolve(filePath)), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(envelope, null, 2), { mode: 0o600 });
  await fs.rename(tmp, filePath);
  return envelope;
}

/** Reads filePath and decrypts it. Throws on wrong passphrase/corruption. */
export async function decryptMemoryFile(filePath, passphrase) {
  checkFilePath(filePath);
  return decryptJSON(await fs.readFile(filePath, 'utf8'), passphrase);
}

/** Synchronous twin of encryptMemoryFile, for startup paths. */
export function encryptMemoryFileSync(filePath, value, passphrase, options = {}) {
  checkFilePath(filePath);
  const envelope = encryptJSON(value, passphrase, options);
  mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
  writeFileSync(tmp, JSON.stringify(envelope, null, 2), { mode: 0o600 });
  renameSync(tmp, filePath);
  return envelope;
}

/** Synchronous twin of decryptMemoryFile. */
export function decryptMemoryFileSync(filePath, passphrase) {
  checkFilePath(filePath);
  return decryptJSON(readFileSync(filePath, 'utf8'), passphrase);
}
