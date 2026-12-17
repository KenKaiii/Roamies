// P3: approval policy engine for the Advanced fork. Pure classification (no action is taken here):
// every proposed action gets a risk level, a decision (allow / ask / block) and a Hinglish dry-run
// preview the user can read before anything happens. When unsure, ask; secrets and blocked apps, never.
import fs from 'node:fs';
import nodePath from 'node:path';
import { isRiskyClick } from './safety.mjs';

export const RISK = { LOW: 'low', MEDIUM: 'medium', HIGH: 'high', CRITICAL: 'critical' };
export const RISK_LEVELS = [RISK.LOW, RISK.MEDIUM, RISK.HIGH, RISK.CRITICAL];
export const DECISION = { ALLOW: 'allow', ASK: 'ask', BLOCK: 'block' };
export const ACTION_TYPES = ['read', 'file-edit', 'command', 'click', 'type', 'send', 'delete'];

// Apps the agent must never drive: banking / payments and password managers / authenticators.
// Matched case-insensitively as a substring of the app name (or bundle id), so "HDFC Bank" and
// "com.hdfcbank.mobile" both hit. Extend with policy.extraBlockedApps, replace with policy.blockedApps.
export const DEFAULT_BLOCKED_APPS = [
  // Banking and payments (India-first, plus common global ones).
  'sbi',
  'state bank',
  'hdfc',
  'icici',
  'axis bank',
  'kotak',
  'yes bank',
  'pnb',
  'punjab national',
  'bank of baroda',
  'canara bank',
  'union bank',
  'idfc',
  'indusind',
  'federal bank',
  'rbl bank',
  'paytm',
  'phonepe',
  'google pay',
  'gpay',
  'bhim',
  'upi',
  'razorpay',
  'cred',
  'mobikwik',
  'freecharge',
  'netbanking',
  'net banking',
  'banking',
  'chase',
  'wells fargo',
  'bank of america',
  'citibank',
  'hsbc',
  'barclays',
  'revolut',
  'wise',
  'paypal',
  'venmo',
  'cash app',
  'binance',
  'coinbase',
  'zerodha',
  'groww',
  'upstox',
  // Password managers and authenticators.
  '1password',
  'bitwarden',
  'lastpass',
  'dashlane',
  'keepass',
  'keeper',
  'nordpass',
  'proton pass',
  'keychain access',
  'authy',
  'google authenticator',
  'microsoft authenticator',
  'aegis',
  'ente auth',
];

export const DEFAULT_POLICY = {
  blockedApps: null, // null = DEFAULT_BLOCKED_APPS
  extraBlockedApps: [],
  trustedApps: [], // normal clicks/typing in these apps need no yes (blocked apps still win)
  allowFileEdit: false, // file edits ask by default; the undo journal makes them reversible, not silent
};

const norm = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** The blocklist entry an app name matches, or null. Matching ignores case and punctuation. */
export function matchBlockedApp(app, policy = {}) {
  if (!app) return null;
  const list = [...(policy.blockedApps ?? DEFAULT_BLOCKED_APPS), ...(policy.extraBlockedApps ?? [])];
  const name = ` ${norm(app)} `;
  for (const entry of list) {
    const needle = norm(entry);
    if (needle && name.includes(needle)) return entry;
  }
  return null;
}
export const isBlockedApp = (app, policy = {}) => matchBlockedApp(app, policy) !== null;

// Secret material: API keys and friends. Used for previews and the audit log so a secret that
// somehow reaches either is never shown or stored. Order matters: specific shapes first.
const SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\bglpat-[A-Za-z0-9_-]{16,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}\b/g, // JWT
  /\b(api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|password|passwd|secret|token)\s*[:=]\s*("[^"]*"|'[^']*'|\S+)/gi,
];
export const REDACTED = '[REDACTED]';

/** A string with anything that looks like a key/token/password replaced by [REDACTED]. */
export function stripSecrets(text) {
  let out = String(text ?? '');
  for (const re of SECRET_PATTERNS.slice(0, -1)) out = out.replace(re, REDACTED);
  // The key=value pattern keeps the key name so logs stay readable: api_key=[REDACTED].
  return out.replace(SECRET_PATTERNS.at(-1), (m, key) => `${key}=${REDACTED}`);
}

const SECRET_KEYS = /^(password|passwd|secret|token|api[_-]?key|access[_-]?token|auth|authorization|cookie|otp|cvv|pin)$/i;
/** Deep copy of a value with secrets stripped from strings and secret-named keys blanked. */
export function redactValue(value, depth = 0) {
  if (depth > 8) return REDACTED;
  if (typeof value === 'string') return stripSecrets(value);
  if (Array.isArray(value)) return value.map((v) => redactValue(v, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = SECRET_KEYS.test(k) ? REDACTED : redactValue(v, depth + 1);
    return out;
  }
  return value;
}

// Paths that hold secrets or startup control: no action type may touch them.
const SECRET_PATH =
  /(^|\/)(\.ssh|\.gnupg|\.aws|\.azure|\.password-store|\.local\/share\/keyrings|keychains)(\/|$)|\.env(\.[\w-]+)?$|\.(pem|p12|pfx|keystore|jks|key)$|(^|\/)id_(rsa|ed25519|ecdsa|dsa)(\.pub)?$|(^|\/)(\.netrc|\.npmrc|\.git-credentials|credentials|secrets\.json)$/i;
export const isSecretPath = (p) => SECRET_PATH.test(String(p ?? '').replace(/\\/g, '/'));

// Commands that are never run, however the user is asked. Mirrors the spirit of safety.mjs.
const BLOCKED_COMMAND = [
  [/\bsudo\b|\bdoas\b|\bpkexec\b/, 'admin rights chahiye honge'],
  [/\brm\s+(-[a-z]*[rf][a-z]*\s+)+(\/|~|\$HOME|\*|\.\.?)([\s/]|$)/, 'poora folder/system delete ho sakta hai'],
  [/\bmkfs\b|\bformat\s+[a-z]:|\bdiskpart\b|\bdd\b[^|]*\bof=/, 'disk erase ho sakti hai'],
  [/\b(shutdown|reboot|halt|poweroff)\b/, 'computer band/restart ho jayega'],
  [/\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(sh|bash|zsh|python3?|node)\b/, 'internet se code download karke seedha chalega'],
  [/\bchmod\s+-R\s+777\b/, 'saari permissions khul jayengi'],
  [/:\(\)\s*\{\s*:\|:&\s*\}\s*;/, 'fork bomb hai'],
  [/\bsecurity\s+(find-(generic|internet)-password|dump-keychain)\b/, 'saved passwords padhe jayenge'],
  [/\bcat\b[^|]*(\.ssh|\.env|\.aws|id_rsa|credentials)/, 'secret file padhi jayegi'],
];
const READ_ONLY_COMMAND =
  /^\s*(ls|pwd|date|whoami|hostname|uname|echo|printf|cat|head|tail|wc|file|stat|du|df|grep|rg|find|which|git\s+(status|log|diff|branch|show)|node\s+(--version|-v)|npm\s+(ls|list|view)|python3?\s+(--version|-V))\b[^|;&<>]*$/;
const RISKY_COMMAND =
  /\b(rm|rmdir|mv|cp|git\s+(push|commit|reset|clean)|npm\s+(install|publish)|pip3?\s+install|brew\s+install|curl|wget|kill|killall|chmod|chown|touch|mkdir)\b/;

const short = (s, n = 80) => {
  const t = stripSecrets(String(s ?? ''))
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

// Hinglish dry-run preview: what would happen, and that nothing has happened yet.
function previewFor(action, decision, reason) {
  const app = action.app ? ` '${short(action.app, 40)}' app mein` : '';
  const target = action.path
    ? ` '${short(action.path, 60)}'`
    : action.command
      ? ` command '${short(action.command, 60)}'`
      : action.label
        ? ` '${short(action.label, 40)}' par`
        : '';
  const verb =
    {
      read: `${target || ' ye'} padhunga`,
      'file-edit': `${target || ' file'} edit karunga`,
      command: `${target || ' command'} chalaunga`,
      click: `${app}${target || ''} click karunga`,
      type: `${app} text type karunga`,
      send: `${app}${target || ' message'} bhejunga`,
      delete: `${target || ' ye'} delete karunga`,
    }[action.type] ?? `${app} ye action karunga`;
  const tail =
    decision === DECISION.ALLOW
      ? 'Ye low-risk hai, bina permission ke kar sakta hoon. Abhi kuch nahi hua hai (dry-run).'
      : decision === DECISION.ASK
        ? `Aapki permission chahiye — haan bolenge tabhi karunga. Abhi kuch nahi hua hai (dry-run).${reason ? ` Wajah: ${reason}.` : ''}`
        : `Ye main nahi karunga${reason ? `, kyunki ${reason}` : ''}. Kuch change nahi hua hai.`;
  return `Dry-run: main${verb}. ${tail}`;
}

/**
 * Classify one proposed action.
 * action: { type, app?, path?, command?, label?, text?, field? }
 * Returns { risk, decision, preview, reasons, type }.
 */
export function classifyAction(action = {}, policy = {}) {
  const p = { ...DEFAULT_POLICY, ...policy };
  const type = ACTION_TYPES.includes(action.type) ? action.type : 'unknown';
  const reasons = [];
  const done = (risk, decision, reason) => {
    if (reason) reasons.push(reason);
    return { risk, decision, preview: previewFor({ ...action, type }, decision, reason), reasons, type };
  };

  // 1. Blocked apps: never drive banking or password managers, not even to "just look".
  const blocked = matchBlockedApp(action.app, p);
  if (blocked)
    return done(
      RISK.CRITICAL,
      DECISION.BLOCK,
      `'${action.app}' blocklist mein hai (${blocked}) — banking/password apps main kabhi nahi chalata`,
    );

  // 2. Secret paths: no read, edit, delete or command may touch them.
  if (action.path && isSecretPath(action.path))
    return done(RISK.CRITICAL, DECISION.BLOCK, `'${short(action.path, 60)}' mein passwords/keys hain`);
  if (action.command && /\.(ssh|aws|gnupg)\b|\.env\b|id_(rsa|ed25519)/.test(action.command)) {
    return done(RISK.CRITICAL, DECISION.BLOCK, 'command secret files ko chhoo rahi hai');
  }

  // 3. Typing secrets: OTP / password / PIN / CVV fields, or text that is itself a key.
  if (type === 'type') {
    const field = `${action.field ?? ''} ${action.label ?? ''}`;
    if (/\b(otp|password|passcode|pin|cvv|mpin|upi pin)\b|पासवर्ड|ओटीपी/i.test(field)) {
      return done(RISK.CRITICAL, DECISION.BLOCK, 'ye OTP/password/PIN wala field hai — ye aapko khud bharna hoga');
    }
    if (action.text && stripSecrets(action.text) !== String(action.text)) {
      return done(RISK.CRITICAL, DECISION.BLOCK, 'type hone wale text mein API key/secret jaisa kuch hai');
    }
  }

  switch (type) {
    case 'read':
      return done(RISK.LOW, DECISION.ALLOW, 'sirf padhna hai, kuch change nahi hoga');
    case 'file-edit':
      return p.allowFileEdit
        ? done(RISK.MEDIUM, DECISION.ALLOW, 'file edit hai, undo snapshot se wapas ho sakta hai')
        : done(RISK.MEDIUM, DECISION.ASK, 'file badlegi (pehle undo snapshot lunga)');
    case 'command': {
      const cmd = String(action.command ?? '');
      if (!cmd.trim()) return done(RISK.HIGH, DECISION.ASK, 'command khaali/unknown hai');
      for (const [re, why] of BLOCKED_COMMAND) if (re.test(cmd)) return done(RISK.CRITICAL, DECISION.BLOCK, why);
      if (READ_ONLY_COMMAND.test(cmd)) return done(RISK.LOW, DECISION.ALLOW, 'read-only command hai');
      if (RISKY_COMMAND.test(cmd)) return done(RISK.HIGH, DECISION.ASK, 'ye command files/system badal sakti hai');
      return done(RISK.MEDIUM, DECISION.ASK, 'command chalegi, asar pehle confirm kar lein');
    }
    case 'click': {
      const label = action.label ?? action.text ?? '';
      if (label && isRiskyClick(label)) return done(RISK.HIGH, DECISION.ASK, `'${short(label, 40)}' jaisa risky button hai`);
      return done(RISK.LOW, DECISION.ALLOW, 'normal click hai');
    }
    case 'type': {
      const trusted = action.app && p.trustedApps.some((a) => norm(a) === norm(action.app));
      return trusted
        ? done(RISK.MEDIUM, DECISION.ALLOW, 'trusted app mein normal typing hai')
        : done(RISK.MEDIUM, DECISION.ASK, 'kisi app mein text type hoga');
    }
    case 'send':
      return done(RISK.HIGH, DECISION.ASK, 'bheja gaya message/payment wapas nahi aata');
    case 'delete': {
      const path = String(action.path ?? '').replace(/\\/g, '/');
      if (/^(\/|~|\$HOME|\*|\.\.?)$/.test(path.trim()) || /(^|\/)(Documents|Desktop|Downloads|Library)\/?$/.test(path)) {
        return done(RISK.CRITICAL, DECISION.BLOCK, 'poora important folder delete ho jayega');
      }
      return done(RISK.HIGH, DECISION.ASK, 'delete hone ke baad wapas laana mushkil hai');
    }
    default:
      return done(RISK.HIGH, DECISION.ASK, 'unknown action type hai, pehle confirm kar lein');
  }
}

/**
 * Append-only audit log. Entries are secret-stripped on the way in, kept in memory, optionally
 * appended to a JSONL file, and exportable as JSONL for review.
 */
export class AuditLog {
  constructor({ file = null, maxEntries = 1000, now = () => new Date() } = {}) {
    this.file = file;
    this.maxEntries = maxEntries;
    this.now = now;
    this._entries = [];
    if (file) fs.mkdirSync(nodePath.dirname(nodePath.resolve(file)), { recursive: true });
  }

  /** Record one entry (action, decision, outcome...). Returns the stored, redacted entry. */
  append(entry = {}) {
    const stored = redactValue({ ts: this.now().toISOString(), ...entry });
    this._entries.push(stored);
    if (this._entries.length > this.maxEntries) this._entries.splice(0, this._entries.length - this.maxEntries);
    if (this.file) fs.appendFileSync(this.file, `${JSON.stringify(stored)}\n`, 'utf8');
    return stored;
  }

  /** Convenience: classify + record in one step. Returns the classification. */
  record(action, policy = {}, outcome = null) {
    const verdict = classifyAction(action, policy);
    this.append({ action, risk: verdict.risk, decision: verdict.decision, reasons: verdict.reasons, ...(outcome ? { outcome } : {}) });
    return verdict;
  }

  entries() {
    return this._entries.map((e) => ({ ...e }));
  }
  get size() {
    return this._entries.length;
  }
  clear() {
    this._entries = [];
  }

  /** All entries as JSON Lines (one JSON object per line, trailing newline when non-empty). */
  exportJSONL() {
    return this._entries.length ? `${this._entries.map((e) => JSON.stringify(e)).join('\n')}\n` : '';
  }
  export() {
    return this.exportJSONL();
  }

  /** Rebuild a log from exported JSONL (blank/garbled lines are skipped, secrets re-stripped). */
  static fromJSONL(text, opts = {}) {
    const log = new AuditLog(opts);
    for (const line of String(text ?? '').split('\n')) {
      if (!line.trim()) continue;
      try {
        log._entries.push(redactValue(JSON.parse(line)));
      } catch {
        /* skip garbled line */
      }
    }
    return log;
  }
}
