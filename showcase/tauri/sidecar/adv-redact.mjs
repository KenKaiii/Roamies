// P3: sensitive-screen detection. Before a screenshot/OCR result is shown to a model or stored,
// decide whether the screen holds secrets (OTP, password, CVV, UPI PIN, banking...) in English,
// roman Hindi or Devanagari. Strong signals block the capture, medium signals blur it.
// Reasons name the category only — never the secret digits themselves.
import { matchBlockedApp } from './adv-approval.mjs';

// [category, pattern, strength] — strength 2 = block, 1 = blur.
const SIGNALS = [
  ['otp', /\b(otp|one[-\s]?time\s+(password|pin|code)|verification code)\b/i, 2],
  ['otp', /ओटीपी|एक\s*बार\s*का\s*(पासवर्ड|कोड)|otp\s*(bheja|aaya|daalo|daalein|bharo|enter)/i, 2],
  ['password', /\b(password|passcode|passwd)\b/i, 2],
  ['password', /पासवर्ड|गुप्त\s*शब्द|password\s*(daalo|daalein|bharo|likho)/i, 2],
  ['cvv', /\bcvv\b|सीवीवी|card verification/i, 2],
  ['upi-pin', /\b(upi\s*pin|mpin|m-pin)\b/i, 2],
  ['upi-pin', /यूपीआई\s*पिन|upi\s*pin\s*(daalo|daalein|bharo)/i, 2],
  ['pin', /\b(enter|your|new|confirm)\s+pin\b|\bpin\s*(daalo|daalein|bharo|enter)\b/i, 2],
  ['pin', /पिन\s*(डालो|डालें|भरो|दर्ज)|अपना\s*पिन/i, 2],
  ['card-number', /\b(card\s*(number|no\.?)|debit card|credit card)\b/i, 2],
  ['card-number', /कार्ड\s*(नंबर|संख्या)|डेबिट\s*कार्ड|क्रेडिट\s*कार्ड/i, 2],
  ['bank-account', /\b(account\s*(number|no\.?)|ifsc|net\s*banking|internet banking)\b/i, 1],
  ['bank-account', /खाता\s*(नंबर|संख्या)|बैंक\s*खाता|नेट\s*बैंकिंग/i, 1],
  ['banking', /\b(bank|banking|balance|statement|fund transfer|neft|rtgs|imps)\b/i, 1],
  ['banking', /बैंक|बैलेंस|खाते\s*में|पैसे\s*(bhejo|transfer)/i, 1],
  ['login', /\b(sign in|log ?in|login)\b/i, 1],
  ['login', /लॉग\s*इन|साइन\s*इन/i, 1],
  ['secret', /\b(secret|private key|api key|seed phrase|recovery phrase)\b/i, 2],
  ['secret', /गुप्त|गोपनीय/i, 1],
];

// Digit shapes that are secrets even with no keyword around them.
const DIGIT_SHAPES = [
  ['card-number', /\b(?:\d{4}[ -]?){3}\d{4}\b/], // 16-digit card, grouped or not
  ['aadhaar', /\b\d{4}\s\d{4}\s\d{4}\b/], // Aadhaar-style 4-4-4 (also matches card prefix; either way block)
];

/** Mask long digit runs (card / account / OTP shaped) in text meant for display or logs. */
export function redactText(text) {
  return String(text ?? '')
    .replace(/\b(?:\d{4}[ -]?){3}\d{4}\b/g, '•••• •••• •••• ••••')
    .replace(/\b\d{12,}\b/g, '••••••••')
    .replace(/\b(otp|code|pin)\D{0,12}(\d{4,8})\b/gi, '$1 ••••');
}

/**
 * screen: { windowTitle?, ocrText?, app?, text? }
 * Returns { sensitive, reasons, action: 'block'|'blur'|'allow', categories, score }.
 * score is the strongest signal strength found (0 none, 1 blur-level, 2 block-level).
 */
export function detectSensitiveScreen(screen = {}, policy = {}) {
  const reasons = [];
  const categories = new Set();
  let score = 0;
  const hit = (category, strength, reason) => {
    categories.add(category);
    score = Math.max(score, strength);
    if (!reasons.includes(reason)) reasons.push(reason);
  };

  // A blocked app (banking / password manager) is sensitive whatever the OCR says.
  const blocked = matchBlockedApp(screen.app, policy);
  if (blocked) hit('blocked-app', 2, `app '${screen.app}' blocklist mein hai (${blocked})`);

  const haystack = [screen.windowTitle, screen.ocrText, screen.text].filter(Boolean).join('\n');
  for (const [category, re, strength] of SIGNALS) {
    if (re.test(haystack)) hit(category, strength, `screen par ${category} se juda text dikha`);
  }
  for (const [category, re] of DIGIT_SHAPES) {
    if (re.test(haystack)) hit(category, 2, `screen par ${category} jaisa number dikha`);
  }
  // An OTP keyword near a 4–8 digit code is the classic "share your OTP" screen: still block,
  // and say so plainly. (The keyword alone already blocks; this only sharpens the reason.)
  if (categories.has('otp') && /\b\d{4,8}\b/.test(haystack)) {
    hit('otp', 2, 'screen par OTP code ke digits bhi dikhe — ye kabhi share nahi karna');
  }

  const action = score >= 2 ? 'block' : score === 1 ? 'blur' : 'allow';
  return { sensitive: score > 0, reasons, action, categories: [...categories], score };
}
