// P8: skill permission manifests. A skill declares what it needs — files, network hosts, commands —
// in a manifest object or in SKILL.md frontmatter. Before install, installDecision() says allow /
// ask / block with reasons: commands and network always ask, secret paths always block.
// pinVersion()/rollbackMetadata() record exactly which version was approved, so an update can be
// rolled back to it. Pure functions; nothing here installs anything.
import crypto from 'node:crypto';
import { isSecretPath, stripSecrets } from './adv-approval.mjs';

export const PERMISSION_KINDS = ['files', 'network', 'commands'];
const NAME_OK = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const VERSION_OK = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

const asStringList = (v) => {
  const list = Array.isArray(v) ? v : v == null || v === '' ? [] : [v];
  return [...new Set(list.map((x) => String(x).trim()).filter(Boolean))];
};

/** Normalize any manifest-shaped object into { name, version, description, permissions }. */
export function normalizeManifest(input = {}) {
  const perms = input.permissions ?? {};
  return {
    name: String(input.name ?? '').trim(),
    version: String(input.version ?? '').trim(),
    description: String(input.description ?? '').trim(),
    permissions: {
      files: asStringList(perms.files ?? input.files),
      network: asStringList(perms.network ?? input.network),
      commands: asStringList(perms.commands ?? input.commands),
    },
  };
}

// Minimal frontmatter reader for the subset skills actually write:
//   ---
//   name: pdf-tools
//   version: 1.2.0
//   permissions:
//     files: [~/Documents/**, ~/Downloads/*.pdf]
//     network:
//       - api.example.com
//     commands:
//       - pdftotext
//   ---
// Scalars, inline [a, b] lists and "- item" lists, one nesting level (permissions:). Quotes optional.
function parseFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text.trimStart());
  if (!match) return null;
  const root = {};
  let section = null; // current "permissions:" style mapping
  let listKey = null; // key currently collecting "- item" lines
  let listOwner = null;
  const unquote = (s) => s.trim().replace(/^(['"])([\s\S]*)\1$/, '$2');
  const inlineList = (s) => s.slice(1, -1).split(',').map(unquote).filter(Boolean);

  for (const rawLine of match[1].split(/\r?\n/)) {
    if (!rawLine.trim() || rawLine.trim().startsWith('#')) continue;
    const indent = rawLine.length - rawLine.trimStart().length;
    const line = rawLine.trim();
    if (line.startsWith('- ')) {
      if (listKey) {
        listOwner[listKey] ??= [];
        listOwner[listKey].push(unquote(line.slice(2)));
      }
      continue;
    }
    const kv = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (!kv) continue;
    const [, key, value] = kv;
    const owner = indent > 0 && section ? section : root;
    if (indent === 0) {
      section = null;
      listKey = null;
    }
    if (value === '') {
      // Either a nested mapping (permissions:) or a "- item" list follows; support both.
      owner[key] = {};
      section = indent === 0 ? owner[key] : section;
      listKey = key;
      listOwner = owner;
      // If items follow, the {} is replaced by the list on first push (see below via marker).
      owner[key] = [];
      if (indent === 0 && key === 'permissions') {
        owner[key] = {};
        section = owner[key];
        listKey = null;
      }
    } else if (value.startsWith('[') && value.endsWith(']')) {
      owner[key] = inlineList(value);
      listKey = null;
    } else {
      owner[key] = unquote(value);
      listKey = null;
    }
  }
  // A permissions: section that collected nothing stays {}; stray empty lists normalize away later.
  return root;
}

/**
 * Parse a manifest from an object, a JSON string, or SKILL.md text with frontmatter.
 * Throws TypeError when the input is none of those. Use validateManifest() for field checks.
 */
export function parseManifest(input) {
  if (input && typeof input === 'object' && !Array.isArray(input)) return normalizeManifest(input);
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (trimmed.startsWith('{')) {
      try {
        return normalizeManifest(JSON.parse(trimmed));
      } catch {
        throw new TypeError('manifest JSON could not be parsed');
      }
    }
    const front = parseFrontmatter(input);
    if (front) return normalizeManifest(front);
  }
  throw new TypeError('manifest must be an object, JSON, or SKILL.md text with --- frontmatter');
}

/** Field-level checks. Returns { valid, errors, warnings } — warnings never block on their own. */
export function validateManifest(input) {
  let manifest;
  try {
    manifest = parseManifest(input);
  } catch (e) {
    return { valid: false, errors: [e.message], warnings: [] };
  }
  const errors = [];
  const warnings = [];
  if (!manifest.name) errors.push('name is missing');
  else if (!NAME_OK.test(manifest.name)) errors.push(`name '${manifest.name}' must be letters/digits/-/_ (max 64)`);
  if (!manifest.version) errors.push('version is missing');
  else if (!VERSION_OK.test(manifest.version)) errors.push(`version '${manifest.version}' is not semver (x.y.z)`);

  const rawPerms = (input && typeof input === 'object' ? input.permissions : null) ?? {};
  for (const key of Object.keys(rawPerms)) {
    if (!PERMISSION_KINDS.includes(key)) warnings.push(`unknown permission kind '${key}' will be ignored`);
  }
  for (const host of manifest.permissions.network) {
    if (host === '*') warnings.push('network: * means any host on the internet');
    else if (/^[a-z]+:\/\//i.test(host) && !/^https:\/\//i.test(host)) errors.push(`network '${host}': only https hosts are allowed`);
    else if (host.includes('@')) errors.push(`network '${host}': credentials in a host entry are not allowed`);
    else if (!/^[a-z0-9.*-]+(\.[a-z0-9-]+)+(:\d+)?(\/\S*)?$/i.test(host.replace(/^https:\/\//i, ''))) {
      errors.push(`network '${host}' does not look like a hostname`);
    }
  }
  for (const cmd of manifest.permissions.commands) {
    if (cmd.length > 200) warnings.push(`command '${cmd.slice(0, 40)}…' is very long`);
  }
  if (!PERMISSION_KINDS.some((k) => manifest.permissions[k].length)) {
    warnings.push('skill asks for no permissions at all');
  }
  return { valid: errors.length === 0, errors, warnings };
}

// File access that is never granted to a skill, whatever the user is asked.
function fileVerdict(path) {
  const p = String(path).replace(/\\/g, '/');
  if (isSecretPath(p) || /(^|\/)(\.ssh|\.aws|\.gnupg|keychains)(\/|$)/i.test(p)) return ['block', `'${p}' mein passwords/keys hain`];
  if (/^(\/|~|\$HOME)\/?(\*\*)?$/.test(p.trim())) return ['block', `'${p}' poori disk/home hai — itna access kabhi nahi`];
  if (/^\/(etc|usr|bin|sbin|System|Library|Windows|Program Files)(\/|$)/i.test(p)) return ['block', `'${p}' system folder hai`];
  if (/(^|\/)\*\*(\/|$)/.test(p) && !/^[~/]/.test(p)) return ['ask', `'${p}' broad pattern hai`];
  if (/^~\/?\*\*/.test(p) || p === '~/**') return ['block', `'${p}' poora home folder hai`];
  return [null, null];
}

const BLOCKED_SKILL_COMMAND =
  /\b(sudo|doas|pkexec|mkfs|shutdown|reboot)\b|\brm\s+(-[a-z]*[rf][a-z]*\s+)+(\/|~|\*)|\b(curl|wget)\b[^|]*\|\s*(sh|bash|zsh)\b|\bdd\b[^|]*\bof=/;

/**
 * Decide whether a skill may be installed.
 * policy: { allowNetwork?: string[], allowCommands?: string[], blockNetwork?: boolean, blockCommands?: boolean }
 * Commands and network always ask unless every entry is allowlisted in policy; secret paths,
 * system folders, dangerous commands and invalid manifests block outright.
 * Returns { decision: 'allow'|'ask'|'block', reasons, manifest }.
 */
export function installDecision(input, policy = {}) {
  const { valid, errors } = validateManifest(input);
  let manifest = null;
  try {
    manifest = parseManifest(input);
  } catch {
    /* reported via errors */
  }
  if (!valid || !manifest) {
    return { decision: 'block', reasons: errors.map((e) => `manifest galat hai: ${e}`), manifest };
  }
  const reasons = [];
  let decision = 'allow';
  const raise = (level, reason) => {
    reasons.push(reason);
    if (level === 'block') decision = 'block';
    else if (level === 'ask' && decision !== 'block') decision = 'ask';
  };

  for (const path of manifest.permissions.files) {
    const [level, why] = fileVerdict(path);
    if (level) raise(level, `files: ${why}`);
  }
  const { network, commands } = manifest.permissions;
  if (network.length) {
    if (policy.blockNetwork) raise('block', 'policy network access band rakhti hai');
    else if (network.every((h) => (policy.allowNetwork ?? []).includes(h))) {
      reasons.push(`network: ${network.join(', ')} pehle se allowlisted hai`);
    } else raise('ask', `network: ye skill ${network.join(', ')} se baat karegi — permission chahiye`);
  }
  if (commands.length) {
    for (const cmd of commands) {
      if (BLOCKED_SKILL_COMMAND.test(cmd)) raise('block', `commands: '${stripSecrets(cmd)}' khatarnak hai, kabhi nahi chalegi`);
    }
    if (decision !== 'block') {
      if (policy.blockCommands) raise('block', 'policy command access band rakhti hai');
      else if (commands.every((c) => (policy.allowCommands ?? []).includes(c))) {
        reasons.push('commands: saari commands pehle se allowlisted hain');
      } else raise('ask', `commands: ye skill '${commands.map((c) => stripSecrets(c)).join("', '")}' chala sakti hai — permission chahiye`);
    }
  }
  if (decision === 'allow' && !reasons.length) reasons.push('sirf narrow file access hai, koi network/command nahi');
  return { decision, reasons, manifest };
}

const canonical = (value) => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
};
export const manifestChecksum = (input) =>
  crypto
    .createHash('sha256')
    .update(canonical(parseManifest(input)))
    .digest('hex');

/** Compare semver-ish versions: -1, 0 or 1. Pre-release tags sort before the release. */
export function compareVersions(a, b) {
  const parse = (v) => {
    const [core, pre = ''] = String(v).split('-', 2);
    return { nums: core.split('.').map((n) => parseInt(n, 10) || 0), pre };
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    if ((pa.nums[i] ?? 0) !== (pb.nums[i] ?? 0)) return (pa.nums[i] ?? 0) < (pb.nums[i] ?? 0) ? -1 : 1;
  }
  if (pa.pre === pb.pre) return 0;
  if (!pa.pre) return 1;
  if (!pb.pre) return -1;
  return pa.pre < pb.pre ? -1 : 1;
}

/**
 * Pin the approved version of a skill: a record of name, version, checksum and the full manifest
 * snapshot, so a later update can be checked against it and rolled back to it.
 */
export function pinVersion(input, { pinnedAt = new Date(), source = '' } = {}) {
  const manifest = parseManifest(input);
  const { valid, errors } = validateManifest(manifest);
  if (!valid) throw new TypeError(`cannot pin an invalid manifest: ${errors.join('; ')}`);
  return {
    name: manifest.name,
    version: manifest.version,
    pinned: true,
    pinnedAt: (pinnedAt instanceof Date ? pinnedAt : new Date(pinnedAt)).toISOString(),
    source: String(source ?? ''),
    checksum: manifestChecksum(manifest),
    manifest: structuredClone(manifest),
  };
}

/** Is this manifest exactly the pinned one (same name, version and checksum)? */
export function isPinnedVersion(input, pin) {
  if (!pin) return false;
  try {
    const manifest = parseManifest(input);
    return manifest.name === pin.name && manifest.version === pin.version && manifestChecksum(manifest) === pin.checksum;
  } catch {
    return false;
  }
}

/**
 * Metadata for rolling back from the current manifest to a pinned earlier one.
 * Returns { name, fromVersion, toVersion, canRollback, direction, reason, checksum }.
 */
export function rollbackMetadata(current, pin) {
  if (!pin?.manifest) {
    return {
      name: null,
      fromVersion: null,
      toVersion: null,
      canRollback: false,
      direction: 'none',
      reason: 'koi pinned version record nahi hai',
      checksum: null,
    };
  }
  let manifest;
  try {
    manifest = parseManifest(current);
  } catch {
    return {
      name: pin.name,
      fromVersion: null,
      toVersion: pin.version,
      canRollback: false,
      direction: 'none',
      reason: 'current manifest padha nahi gaya',
      checksum: pin.checksum,
    };
  }
  if (manifest.name !== pin.name) {
    return {
      name: manifest.name,
      fromVersion: manifest.version,
      toVersion: pin.version,
      canRollback: false,
      direction: 'none',
      reason: `'${manifest.name}' aur pinned '${pin.name}' alag skills hain`,
      checksum: pin.checksum,
    };
  }
  const cmp = compareVersions(manifest.version, pin.version);
  const sameContent = isPinnedVersion(manifest, pin);
  return {
    name: manifest.name,
    fromVersion: manifest.version,
    toVersion: pin.version,
    canRollback: !sameContent,
    direction: sameContent ? 'none' : cmp > 0 ? 'downgrade' : cmp < 0 ? 'upgrade' : 'same-version-different-content',
    reason: sameContent
      ? 'current version pinned version jaisi hi hai, rollback ki zaroorat nahi'
      : `pinned ${pin.version} par wapas ja sakte hain (checksum ${pin.checksum.slice(0, 12)}…)`,
    checksum: pin.checksum,
  };
}
