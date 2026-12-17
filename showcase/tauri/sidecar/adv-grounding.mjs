// P5: grounding confidence. Three ways to locate a UI element — the accessibility/UI tree, OCR
// text position, and a vision model — each optionally reporting { x, y, confidence }. Combine them
// into one score: a weighted average of confidences, plus an agreement bonus when the sources point
// at (nearly) the same place and a penalty when they disagree. Then decide: click, point-and-ask,
// or refuse. Pure math, no I/O.

export const GROUNDING_SOURCES = ['uiTree', 'ocr', 'vision'];
// The UI tree knows exact bounds, OCR knows text, vision is the guessiest — weight accordingly.
export const DEFAULT_WEIGHTS = { uiTree: 0.5, ocr: 0.3, vision: 0.2 };
export const DEFAULT_THRESHOLDS = { click: 0.75, ask: 0.45 };

const clamp01 = (n) => Math.min(1, Math.max(0, n));

function usable(point) {
  if (!point || typeof point !== 'object') return null;
  const x = Number(point.x);
  const y = Number(point.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const confidence = point.confidence == null ? 0.5 : Number(point.confidence);
  if (!Number.isFinite(confidence)) return null;
  return { x, y, confidence: clamp01(confidence) };
}

/**
 * sources: { uiTree?, ocr?, vision? } each { x, y, confidence } (any may be missing).
 * Coordinates may be pixels or normalized 0–1 (detected automatically for the distance math;
 * pass opts.normalized to force it). opts: { weights, agreementScale } — agreementScale is the
 * pixel distance at which agreement fades to zero (default 200px).
 * Returns { score, point, sources, agreement, meanDistance } — point is the confidence-and-weight
 * centroid of the usable sources, or null when there are none (score 0).
 */
export function scoreGrounding(sources = {}, opts = {}) {
  const weights = { ...DEFAULT_WEIGHTS, ...(opts.weights ?? {}) };
  const present = [];
  for (const name of GROUNDING_SOURCES) {
    const point = usable(sources?.[name]);
    if (point && weights[name] > 0) present.push({ name, weight: weights[name], ...point });
  }
  if (!present.length) return { score: 0, point: null, sources: [], agreement: 0, meanDistance: null };

  const totalWeight = present.reduce((sum, s) => sum + s.weight, 0);
  const base = present.reduce((sum, s) => sum + s.weight * s.confidence, 0) / totalWeight;

  // Centroid weighted by source weight × confidence, so a sure source pulls the point to itself.
  const pull = present.map((s) => s.weight * Math.max(s.confidence, 0.01));
  const pullTotal = pull.reduce((a, b) => a + b, 0);
  const point = {
    x: present.reduce((sum, s, i) => sum + s.x * pull[i], 0) / pullTotal,
    y: present.reduce((sum, s, i) => sum + s.y * pull[i], 0) / pullTotal,
  };

  // Agreement: mean pairwise distance, scaled so ~0px = full agreement, >= scale = none.
  const normalized = opts.normalized ?? present.every((s) => Math.abs(s.x) <= 1 && Math.abs(s.y) <= 1);
  const scale = (opts.agreementScale ?? 200) / (normalized ? 1000 : 1);
  let meanDistance = null;
  let agreement = 0;
  let adjustment;
  if (present.length === 1) {
    adjustment = -0.03; // one source only: nothing corroborates it
  } else {
    const distances = [];
    for (let i = 0; i < present.length; i++) {
      for (let j = i + 1; j < present.length; j++) {
        distances.push(Math.hypot(present[i].x - present[j].x, present[i].y - present[j].y));
      }
    }
    meanDistance = distances.reduce((a, b) => a + b, 0) / distances.length;
    agreement = clamp01(1 - meanDistance / scale);
    adjustment = (agreement - 0.5) * 0.3; // +0.15 when sources coincide, -0.15 when far apart
  }

  return {
    score: clamp01(base + adjustment),
    point,
    sources: present.map((s) => s.name),
    agreement,
    meanDistance,
  };
}

/**
 * Turn a score (a number, or the object scoreGrounding returns) into an action:
 * >= click threshold → 'click', >= ask threshold → 'point-and-ask', otherwise 'refuse'.
 * Garbage in → 'refuse': never click on a number we cannot read.
 */
export function decideGrounding(score, thresholds = {}) {
  const { click, ask } = { ...DEFAULT_THRESHOLDS, ...thresholds };
  const value = score && typeof score === 'object' ? Number(score.score) : Number(score);
  if (!Number.isFinite(value)) return 'refuse';
  if (value >= click) return 'click';
  if (value >= ask) return 'point-and-ask';
  return 'refuse';
}

/** Convenience: score + decide in one call. Returns the scoreGrounding result plus `decision`. */
export function groundAndDecide(sources = {}, opts = {}) {
  const result = scoreGrounding(sources, opts);
  return { ...result, decision: decideGrounding(result, opts.thresholds) };
}
