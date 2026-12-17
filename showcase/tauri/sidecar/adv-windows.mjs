// P10 Windows readiness (Roamies Advanced fork) — AGPL-3.0-only.
// Pure decision helpers + honest checklists. Nothing here downloads, builds,
// signs, or publishes anything; callers act on the returned plan.
// Honest limits, stated plainly: the voice model is a ~670 MB optional download,
// code signing for public Windows distribution needs a PAID certificate, and
// SmartScreen reputation is earned over time — there is no free shortcut.

/** Parakeet voice model download size (see voicemodel.mjs; ~670 MB total). */
export const VOICE_MODEL_SIZE_MB = 670;
/** Extra headroom wanted beyond the model itself (temp files, unpacking). */
export const VOICE_MODEL_HEADROOM_MB = 50;

/**
 * voiceModelPlan({ voiceEnabled, alreadyDownloaded, diskFreeMB })
 * -> { action, optional, downloadMB, requiredMB, ... }
 * Actions: 'skip' (voice off), 'use-existing', 'prompt-download' (ask first —
 * 670 MB is never downloaded silently), 'insufficient-disk'.
 * diskFreeMB may be null/undefined when unknown: then we still prompt, and say
 * the disk check could not be done.
 */
export function voiceModelPlan({ voiceEnabled = false, alreadyDownloaded = false, diskFreeMB = null } = {}) {
  const base = { optional: true, requiredMB: VOICE_MODEL_SIZE_MB, headroomMB: VOICE_MODEL_HEADROOM_MB };
  if (!voiceEnabled) {
    return {
      ...base,
      action: 'skip',
      downloadMB: 0,
      reason: 'voice-disabled',
      message: 'Voice band hai, isliye 670 MB ka voice model download nahi hoga. Baad me voice on karne par poochha jayega.',
    };
  }
  if (alreadyDownloaded) {
    return {
      ...base,
      action: 'use-existing',
      downloadMB: 0,
      reason: 'already-downloaded',
      message: 'Voice model pehle se download hai, dobara download nahi hoga.',
    };
  }
  if (diskFreeMB != null && (!Number.isFinite(diskFreeMB) || diskFreeMB < 0)) {
    throw new TypeError('voiceModelPlan: diskFreeMB must be a non-negative number or null.');
  }
  if (diskFreeMB != null && diskFreeMB < VOICE_MODEL_SIZE_MB) {
    return {
      ...base,
      action: 'insufficient-disk',
      downloadMB: VOICE_MODEL_SIZE_MB,
      reason: 'insufficient-disk',
      diskFreeMB,
      shortByMB: VOICE_MODEL_SIZE_MB - diskFreeMB,
      message: `Disk par sirf ${Math.round(diskFreeMB)} MB khaali hai, voice model ko ${VOICE_MODEL_SIZE_MB} MB chahiye. Jagah khaali karo ya voice band rakho — bina model ke bhi app chalega.`,
    };
  }
  const lowSpace = diskFreeMB != null && diskFreeMB < VOICE_MODEL_SIZE_MB + VOICE_MODEL_HEADROOM_MB;
  return {
    ...base,
    action: 'prompt-download',
    downloadMB: VOICE_MODEL_SIZE_MB,
    reason: 'needs-consent',
    diskFreeMB: diskFreeMB ?? null,
    diskChecked: diskFreeMB != null,
    lowSpace,
    message: lowSpace
      ? `Voice ke liye ${VOICE_MODEL_SIZE_MB} MB ka model download hoga. Disk par jagah kam hai (${Math.round(diskFreeMB)} MB), phir bhi chal sakta hai. Download karun?`
      : `Voice ke liye ${VOICE_MODEL_SIZE_MB} MB ka model ek baar download hoga. Ye optional hai — bina iske bhi app chalega, sirf voice input nahi milega. Download karun?`,
  };
}

/**
 * liteBudget({ ramGB, cpuCores }) -> mode + display data + concrete limits.
 * Unknown hardware falls back to 'lite' (safe on weak PCs) and says so.
 * Thresholds: lite < 8 GB RAM or <=2 cores; balanced < 16 GB or <=4 cores; else full.
 */
export function liteBudget({ ramGB = null, cpuCores = null } = {}) {
  const ram = Number.isFinite(ramGB) && ramGB > 0 ? ramGB : null;
  const cores = Number.isFinite(cpuCores) && cpuCores > 0 ? Math.floor(cpuCores) : null;
  const unknown = ram == null && cores == null;
  let mode = 'full';
  if (unknown || (ram != null && ram < 8) || (cores != null && cores <= 2)) mode = 'lite';
  else if ((ram != null && ram < 16) || (cores != null && cores <= 4)) mode = 'balanced';

  const table = {
    lite: {
      label: 'Lite',
      badge: 'Kam RAM/CPU ke liye',
      description: 'Chhota context, kam parallel kaam, halki animations — kamzor PC par bhi smooth.',
      limits: { historyTokens: 12_000, maxTurns: 6, maxParallelAgents: 1, animations: false, voiceModelOptional: true },
    },
    balanced: {
      label: 'Balanced',
      badge: 'Roz ke PC ke liye',
      description: 'Acha context aur 2 parallel kaam, bina PC ko garam kiye.',
      limits: { historyTokens: 48_000, maxTurns: 12, maxParallelAgents: 2, animations: true, voiceModelOptional: true },
    },
    full: {
      label: 'Full',
      badge: 'Taakatwar PC ke liye',
      description: 'Poora context, zyada parallel agents, saari animations.',
      limits: { historyTokens: 120_000, maxTurns: 24, maxParallelAgents: 4, animations: true, voiceModelOptional: true },
    },
  };
  const row = table[mode];
  return {
    mode,
    unknownHardware: unknown,
    ramGB: ram,
    cpuCores: cores,
    display: { label: row.label, badge: row.badge, description: row.description },
    limits: { ...row.limits },
    reason: unknown
      ? 'Hardware ki jaankari nahi mili, isliye safe Lite mode chuna gaya.'
      : `${ram ?? '?'} GB RAM, ${cores ?? '?'} cores ke hisaab se ${row.label} mode.`,
  };
}

/**
 * Honest code-signing checklist. There is no free route to a trusted public
 * Windows installer: a paid OV/EV certificate (or Azure Trusted Signing, also
 * paid/subscription) plus SmartScreen reputation built from real downloads.
 * A self-signed certificate does NOT remove SmartScreen warnings for the public.
 */
export const CODE_SIGNING_STEPS = Object.freeze([
  {
    id: 'buy-cert',
    title: 'Paid code-signing certificate lo',
    detail:
      'Public distribution ke liye paid OV ya EV certificate chahiye (ya Azure Trusted Signing subscription). Self-signed cert public users ke liye SmartScreen warning nahi hatata. Ye kharcha hai — free shortcut nahi hai.',
  },
  {
    id: 'identity',
    title: 'Identity verification poora karo',
    detail:
      'Certificate authority tumhari/organization ki identity verify karega; isme kuch din lag sakte hain. EV cert par hardware token / cloud HSM bhi hota hai.',
  },
  {
    id: 'store-secret',
    title: 'Cert aur password sirf CI secrets me rakho',
    detail:
      'Certificate file, uska password, aur signing keys kabhi repo me commit mat karo. GitHub Actions secrets (ya apne CI ke secret store) me rakho.',
  },
  {
    id: 'sign-binaries',
    title: 'Har .exe aur installer sign karo',
    detail: 'App exe, sidecar/helpers, aur final installer — sab sign karo. Ek bhi unsigned binary SmartScreen ko trigger kar sakta hai.',
  },
  {
    id: 'timestamp',
    title: 'Timestamp server use karo',
    detail: 'RFC3161 timestamp ke saath sign karo, taaki certificate expire hone ke baad bhi purane signed builds valid rahen.',
  },
  {
    id: 'verify',
    title: 'signtool se verify karo',
    detail: 'signtool verify /pa /v se har artifact check karo, aur ek saaf Windows VM par installer chala kar dekho.',
  },
  {
    id: 'smartscreen',
    title: 'SmartScreen reputation samjho',
    detail:
      'OV cert ke saath bhi shuru me "Windows protected your PC" aa sakta hai; reputation downloads ke saath banti hai. EV cert reputation jaldi deta hai, par mehenga hai. Users ko ye sach pehle se batao.',
  },
  {
    id: 'renew',
    title: 'Renewal calendar me daalo',
    detail:
      'Certificate expire hone se pehle renew karo; expired cert se naye builds sign nahi honge aur purani reputation bhi ja sakti hai.',
  },
]);

/** windowsBuildSteps() -> ordered checklist (data only; runs nothing). */
export function windowsBuildSteps() {
  return [
    {
      id: 'prereqs',
      title: 'Prerequisites install karo',
      detail:
        'Node 24+, Rust (MSVC toolchain), Visual Studio Build Tools (C++ workload), WebView2 runtime. Windows par hi build/test karo — cross-compile se installer ki guarantee nahi milti.',
    },
    {
      id: 'sidecar',
      title: 'Sidecar bundle banao',
      detail: 'showcase/tauri/sidecar me npm ci, phir npm test, phir npm run build. Tests green hone par hi aage badho.',
    },
    {
      id: 'helpers',
      title: 'Windows helpers build karo',
      detail: 'voice-win aur hands-win helpers build karo; roamies-hands --smoke ek asal Windows desktop par chalao.',
    },
    {
      id: 'tauri-build',
      title: 'Tauri release build',
      detail:
        'build.sh / tauri build se release installer (NSIS/MSI) banao. Voice model installer me mat daalo — wo 670 MB optional download hai.',
    },
    {
      id: 'sign',
      title: 'Code sign karo',
      detail: 'CODE_SIGNING_STEPS follow karo: paid cert, timestamp, signtool verify. Unsigned installer public me mat bhejo.',
    },
    {
      id: 'clean-vm-test',
      title: 'Saaf Windows VM par test karo',
      detail:
        'Fresh VM par install, first run, voice model prompt, uninstall — sab check karo. SmartScreen dialog aaye to uska screenshot/docs me zikr karo.',
    },
    {
      id: 'draft-release',
      title: 'Draft release banao, khud publish mat karo',
      detail: 'Artifacts draft release me rakho; publish karna hamesha owner ka alag, saaf faisla hoga.',
    },
  ];
}
