/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * The "fits you" model: a small L2-regularised logistic regression over the listing score's metrics.
 * Pure arithmetic, no database. Trained on read; a household's ratings train in milliseconds.
 */

/** Ratings needed before a number is shown, and how many of each kind among them. */
export const MIN_RATINGS = 10;
export const MIN_PER_CLASS = 3;

/** The reasons a thumb may carry, and the features each one points at. */
export const REASONS = Object.freeze({
  price: (key) => key.startsWith('money.'),
  location: (key) => /^(kommune:|area\.|schools\.|work\.)/.test(key),
  size: (key) => key === 'home.size',
  condition: (key) => key === 'home.newBuild' || key === 'home.upkeep',
});

/** How much a reason counts, next to the rating it came with. */
const REASON_WEIGHT = 0.5;
/** Strength of the pull toward "no opinion". */
const LAMBDA = 1;
const ITERATIONS = 500;
const LEARNING_RATE = 0.5;

const sigmoid = (z) => 1 / (1 + Math.exp(-z));

/**
 * A listing as the model sees it: each measured metric as -1..1 around the neutral 50, plus which
 * kommune it is in. Unmeasured and switched-off metrics are absent.
 *
 * @param {import('../score/score.js').ListingScore} score The full score.
 * @param {string|null|undefined} kommuneCode
 * @returns {Record<string, number>}
 */
export function featuresOf(score, kommuneCode) {
  const features = {};
  for (const group of score?.groups ?? []) {
    for (const metric of group.metrics ?? []) {
      if (!metric.missing && !metric.off && metric.score != null) features[metric.key] = (metric.score - 50) / 50;
    }
  }
  if (kommuneCode != null) features[`kommune:${kommuneCode}`] = 1;
  return features;
}

/**
 * @typedef {Object} FitModel
 * @property {boolean} ready
 * @property {number} liked
 * @property {number} disliked
 * @property {number} bias
 * @property {Map<string, number>} weights
 * @property {Map<string, number>} means The average rated listing, the yardstick for the factors.
 */

/**
 * @param {Array<{label: number, weight: number, reasons?: string[], features: Record<string, number>}>} rows
 * @returns {FitModel}
 */
export function trainFit(rows) {
  const liked = rows.filter((row) => row.label === 1).length;
  const disliked = rows.length - liked;
  const model = { ready: false, liked, disliked, bias: 0, weights: new Map(), means: new Map() };
  if (rows.length < MIN_RATINGS || liked < MIN_PER_CLASS || disliked < MIN_PER_CLASS) return model;

  // Both classes weigh the same in total, so "neutral" stays at 50 however many of each there are.
  const total = { 0: 0, 1: 0 };
  for (const row of rows) total[row.label] += row.weight;
  const scale = (row) => (row.weight * (total[0] + total[1])) / (2 * total[row.label]);

  const samples = [];
  for (const row of rows) {
    const entries = Object.entries(row.features);
    samples.push({ y: row.label, w: scale(row), x: entries });
    for (const reason of row.reasons ?? []) {
      const about = entries.filter(([key]) => REASONS[reason]?.(key));
      if (about.length > 0) samples.push({ y: row.label, w: scale(row) * REASON_WEIGHT, x: about });
    }
    for (const [key, value] of entries) model.means.set(key, (model.means.get(key) ?? 0) + value / rows.length);
  }

  const weights = new Map([...model.means.keys()].map((key) => [key, 0]));
  const sumW = samples.reduce((sum, s) => sum + s.w, 0);
  let bias = 0;
  for (let i = 0; i < ITERATIONS; i++) {
    const gradient = new Map([...weights].map(([key, value]) => [key, LAMBDA * value]));
    let biasGradient = 0;
    for (const { x, y, w } of samples) {
      const error = w * (sigmoid(x.reduce((z, [key, value]) => z + weights.get(key) * value, bias)) - y);
      biasGradient += error;
      for (const [key, value] of x) gradient.set(key, gradient.get(key) + error * value);
    }
    const step = LEARNING_RATE / Math.sqrt(sumW);
    for (const [key, value] of weights) weights.set(key, value - (step * gradient.get(key)) / Math.sqrt(sumW));
    bias -= (LEARNING_RATE * biasGradient) / sumW;
  }

  return { ...model, ready: true, bias, weights };
}

/**
 * How well one listing fits, 0-100, and the three things that pulled it most away from the average
 * rated listing. The number starts near 50 and earns its distance from it as ratings arrive.
 *
 * @param {FitModel} model
 * @param {Record<string, number>} features
 * @returns {{score: number, factors: Array<{key: string, up: boolean}>}|null} `null` until ready.
 */
export function predictFit(model, features) {
  if (!model.ready) return null;
  let z = model.bias;
  const factors = [];
  for (const [key, value] of Object.entries(features)) {
    const weight = model.weights.get(key);
    if (weight == null) continue;
    z += weight * value;
    const pull = weight * (value - model.means.get(key));
    if (Math.abs(pull) > 0.02) factors.push({ key, pull });
  }
  const n = model.liked + model.disliked;
  const score = 50 + (100 * sigmoid(z) - 50) * (n / (n + MIN_RATINGS));
  return {
    score: Math.round(score),
    factors: factors
      .sort((a, b) => Math.abs(b.pull) - Math.abs(a.pull))
      .slice(0, 3)
      .map(({ key, pull }) => ({ key, up: pull > 0 })),
  };
}
