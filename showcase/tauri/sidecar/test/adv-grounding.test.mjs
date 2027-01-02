// P5: grounding confidence — weighted sources, agreement bonus/penalty, click/ask/refuse.
import assert from 'node:assert/strict';
import { decideGrounding, groundAndDecide, scoreGrounding } from '../adv-grounding.mjs';

const near = (got, want, eps = 0.001) => assert.ok(Math.abs(got - want) <= eps, `${got} ≈ ${want}`);

// No sources (or only garbage) scores zero and refuses.
for (const sources of [
  {},
  null,
  undefined,
  { uiTree: null },
  { ocr: { x: 'a', y: 1 } },
  { vision: { x: 1 } },
  { uiTree: { x: NaN, y: 2, confidence: 0.9 } },
]) {
  const r = scoreGrounding(sources);
  assert.equal(r.score, 0);
  assert.equal(r.point, null);
  assert.deepEqual(r.sources, []);
  assert.equal(decideGrounding(r), 'refuse');
}

// One confident source: its confidence, minus the small no-corroboration penalty.
{
  const r = scoreGrounding({ uiTree: { x: 100, y: 200, confidence: 0.95 } });
  near(r.score, 0.92);
  assert.deepEqual(r.point, { x: 100, y: 200 });
  assert.deepEqual(r.sources, ['uiTree']);
  assert.equal(r.meanDistance, null);
  assert.equal(decideGrounding(r), 'click');
}

// Missing confidence defaults to 0.5; out-of-range confidence is clamped.
near(scoreGrounding({ ocr: { x: 0, y: 0 } }).score, 0.47);
near(scoreGrounding({ ocr: { x: 0, y: 0, confidence: 7 } }).score, 0.97);
near(scoreGrounding({ ocr: { x: 0, y: 0, confidence: -3 } }).score, 0);

// Three agreeing sources earn the full agreement bonus and click.
{
  const r = scoreGrounding({
    uiTree: { x: 100, y: 100, confidence: 0.8 },
    ocr: { x: 102, y: 99, confidence: 0.8 },
    vision: { x: 99, y: 101, confidence: 0.8 },
  });
  assert.ok(r.agreement > 0.98, `agreement ${r.agreement}`);
  assert.ok(r.score > 0.9, `score ${r.score} beats the 0.8 base`);
  assert.equal(decideGrounding(r), 'click');
  assert.ok(Math.abs(r.point.x - 100) < 3 && Math.abs(r.point.y - 100) < 3, 'centroid near the sources');
}

// The same confidences far apart are penalized below the base — disagreement means ask/refuse.
{
  const sources = {
    uiTree: { x: 0, y: 0, confidence: 0.8 },
    ocr: { x: 800, y: 600, confidence: 0.8 },
    vision: { x: 400, y: 900, confidence: 0.8 },
  };
  const r = scoreGrounding(sources);
  assert.equal(r.agreement, 0);
  near(r.score, 0.65); // 0.8 base - 0.15 penalty
  assert.equal(decideGrounding(r), 'point-and-ask');
}

// Weights: uiTree counts most, vision least (renormalized over present sources).
{
  const uiLed = scoreGrounding({ uiTree: { x: 0, y: 0, confidence: 1 }, vision: { x: 0, y: 0, confidence: 0 } });
  const visionLed = scoreGrounding({ uiTree: { x: 0, y: 0, confidence: 0 }, vision: { x: 0, y: 0, confidence: 1 } });
  assert.ok(uiLed.score > visionLed.score, 'uiTree outweighs vision');
  near(uiLed.score, 0.5 / 0.7 + 0.15);
  // Custom weights flip that.
  const flipped = scoreGrounding(
    { uiTree: { x: 0, y: 0, confidence: 1 }, vision: { x: 0, y: 0, confidence: 0 } },
    { weights: { uiTree: 0.1, vision: 0.9 } },
  );
  assert.ok(flipped.score < uiLed.score);
}

// The centroid is pulled toward the confident source.
{
  const r = scoreGrounding({ uiTree: { x: 0, y: 0, confidence: 1 }, vision: { x: 100, y: 0, confidence: 0.1 } });
  assert.ok(r.point.x < 10, `point x=${r.point.x} hugs the uiTree point`);
}

// Normalized 0–1 coordinates get pixel-equivalent agreement math.
{
  const close = scoreGrounding({ uiTree: { x: 0.5, y: 0.5, confidence: 0.8 }, ocr: { x: 0.502, y: 0.499, confidence: 0.8 } });
  assert.ok(close.agreement > 0.98, `normalized agreement ${close.agreement}`);
  const far = scoreGrounding({ uiTree: { x: 0.1, y: 0.1, confidence: 0.8 }, ocr: { x: 0.9, y: 0.9, confidence: 0.8 } });
  assert.equal(far.agreement, 0);
  // Forcing pixel mode on normalized coords treats them as ~1px apart: full agreement.
  const forced = scoreGrounding(
    { uiTree: { x: 0.1, y: 0.1, confidence: 0.8 }, ocr: { x: 0.9, y: 0.9, confidence: 0.8 } },
    { normalized: false },
  );
  assert.ok(forced.agreement > 0.99);
}

// Scores always land in [0, 1].
for (const sources of [
  { uiTree: { x: 0, y: 0, confidence: 1 }, ocr: { x: 0, y: 0, confidence: 1 }, vision: { x: 0, y: 0, confidence: 1 } },
  { uiTree: { x: 0, y: 0, confidence: 0 }, ocr: { x: 9999, y: 9999, confidence: 0 } },
]) {
  const { score } = scoreGrounding(sources);
  assert.ok(score >= 0 && score <= 1, `score ${score} in range`);
}
near(scoreGrounding({ uiTree: { x: 5, y: 5, confidence: 1 }, ocr: { x: 5, y: 5, confidence: 1 } }).score, 1);

// decideGrounding thresholds, boundaries, custom thresholds, garbage.
assert.equal(decideGrounding(1), 'click');
assert.equal(decideGrounding(0.75), 'click');
assert.equal(decideGrounding(0.749), 'point-and-ask');
assert.equal(decideGrounding(0.45), 'point-and-ask');
assert.equal(decideGrounding(0.449), 'refuse');
assert.equal(decideGrounding(0), 'refuse');
assert.equal(decideGrounding({ score: 0.9 }), 'click');
assert.equal(decideGrounding(0.6, { click: 0.5, ask: 0.3 }), 'click');
assert.equal(decideGrounding(0.4, { click: 0.5, ask: 0.3 }), 'point-and-ask');
for (const garbage of [NaN, undefined, null, 'high', {}, { score: 'x' }]) {
  assert.equal(decideGrounding(garbage), 'refuse', `garbage ${String(garbage)} refuses`);
}

// groundAndDecide bundles both steps.
{
  const r = groundAndDecide({ uiTree: { x: 10, y: 10, confidence: 0.9 }, ocr: { x: 11, y: 10, confidence: 0.9 } });
  assert.equal(r.decision, 'click');
  assert.ok(r.score >= 0.75);
  const weak = groundAndDecide({ vision: { x: 10, y: 10, confidence: 0.3 } });
  assert.equal(weak.decision, 'refuse');
}

console.log('adv-grounding tests: passed');
