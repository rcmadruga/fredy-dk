/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { THRESHOLDS, evidenceOf } from './evidence.js';

/**
 * Verdicts into group weights: a logistic regression of "worth exploring" on the group scores, pulled
 * towards the weights the job has. Few ratings barely move it; many consistent ones do.
 *
 * It is pulled towards the job's weights and not the person's current ones, which may come from an earlier
 * answer of its own: starting from those, the same ratings would push the weights a little further after
 * every acceptance, without anything new having been said.
 *
 * @typedef {import('../feedbackStorage.js').Feedback} Feedback
 */

/** How strongly the weights are held to the job's. In units of ratings, roughly. */
const PRIOR = 3;
/** The intercept is only kept from running away: how picky somebody is says nothing about the weights. */
const INTERCEPT_PRIOR = 0.05;
const MAX_STEPS = 50;

/** "Did they say yes above this", for the sentence on the card. */
const HIGH_SCORE = 70;

const sigmoid = (z) => 1 / (1 + Math.exp(-z));

/**
 * Solve a small symmetric positive definite system by elimination.
 *
 * @param {number[][]} matrix Changed in place.
 * @param {number[]} vector Changed in place.
 * @returns {number[]}
 */
function solve(matrix, vector) {
  const n = vector.length;
  for (let column = 0; column < n; column++) {
    for (let row = column + 1; row < n; row++) {
      const factor = matrix[row][column] / matrix[column][column];
      for (let k = column; k < n; k++) matrix[row][k] -= factor * matrix[column][k];
      vector[row] -= factor * vector[column];
    }
  }
  const result = new Array(n).fill(0);
  for (let row = n - 1; row >= 0; row--) {
    let sum = vector[row];
    for (let k = row + 1; k < n; k++) sum -= matrix[row][k] * result[k];
    result[row] = sum / matrix[row][row];
  }
  return result;
}

/**
 * Fit a logistic regression with a normal prior, by Newton's method.
 *
 * @param {number[][]} features One row per rating, without the intercept.
 * @param {number[]} answers 1 or 0.
 * @param {number[]} prior Where each coefficient is pulled to.
 * @returns {number[]} The coefficients, without the intercept.
 */
export function fitLogistic(features, answers, prior) {
  const start = [0, ...prior];
  const pull = [INTERCEPT_PRIOR, ...prior.map(() => PRIOR)];
  let beta = [...start];
  for (let step = 0; step < MAX_STEPS; step++) {
    const gradient = beta.map((value, i) => pull[i] * (value - start[i]));
    const hessian = beta.map((_, i) => beta.map((__, k) => (i === k ? pull[i] : 0)));
    features.forEach((row, index) => {
      const x = [1, ...row];
      const p = sigmoid(x.reduce((sum, value, i) => sum + value * beta[i], 0));
      for (let i = 0; i < x.length; i++) {
        gradient[i] += (p - answers[index]) * x[i];
        for (let k = 0; k < x.length; k++) hessian[i][k] += p * (1 - p) * x[i] * x[k];
      }
    });
    const move = solve(hessian, gradient);
    // Damped: a full step can overshoot while the curve is flat.
    const longest = Math.max(...move.map(Math.abs));
    const scale = longest > 2 ? 2 / longest : 1;
    beta = beta.map((value, i) => value - scale * move[i]);
    if (longest < 1e-6) break;
  }
  return beta.slice(1);
}

const round1 = (n) => Math.round(n * 10) / 10;

/**
 * The weights one person's verdicts speak for.
 *
 * @param {Object} params
 * @param {Feedback[]} params.rows Their verdicts on the job, newest first.
 * @param {import('../../score/config.js').ScoreConfig|null} params.jobConfig The job's own config.
 * @param {import('../../score/config.js').ScoreConfig|null} params.config What they are scored with now.
 * @param {string} params.userId
 * @param {string} params.jobId
 * @returns {import('../proposalStorage.js').Draft|null}
 */
export function weightProposalFromVerdicts({ rows, jobConfig, config, userId, jobId }) {
  const rated = rows.filter((row) => row.snapshot.score?.groups?.length > 0);
  const yes = rated.filter((row) => row.verdict === 'explore').length;
  if (
    rated.length < THRESHOLDS.regressionRatings ||
    Math.min(yes, rated.length - yes) < THRESHOLDS.regressionPerVerdict
  ) {
    return null;
  }

  const weightIn = (source, id) => source?.groups?.[id] ?? 1;
  // A group without data in any rating has nothing to teach, and one switched off is off on purpose.
  const ids = rated[0].snapshot.score.groups
    .map((group) => group.id)
    .filter(
      (id) =>
        weightIn(jobConfig, id) > 0 &&
        weightIn(config, id) > 0 &&
        rated.some((row) => row.snapshot.score.groups.some((group) => group.id === id && !group.missing && !group.off)),
    );
  if (ids.length < 2) return null;

  // Scores around 0, so a missing one (the neutral 50) argues for nothing.
  const features = rated.map((row) =>
    ids.map((id) => {
      const group = row.snapshot.score.groups.find((entry) => entry.id === id);
      return group == null || group.missing || group.score == null ? 0 : (group.score - 50) / 50;
    }),
  );
  const answers = rated.map((row) => (row.verdict === 'explore' ? 1 : 0));
  const base = ids.map((id) => weightIn(jobConfig, id));
  const fitted = fitLogistic(features, answers, base).map((value) => Math.max(0, value));

  // Weights are relative: what counts is their share, so the sum stays what the job has.
  const sum = (values) => values.reduce((total, value) => total + value, 0);
  if (sum(fitted) === 0) return null;
  const scale = sum(base) / sum(fitted);
  const weights = fitted.map((value) =>
    round1(Math.min(THRESHOLDS.maxWeight, Math.max(THRESHOLDS.minWeight, value * scale))),
  );

  const changes = ids
    .map((id, i) => ({ type: 'group', key: id, from: weightIn(config, id), to: weights[i] }))
    .filter(({ from, to }) => Math.abs(to - from) > THRESHOLDS.weightChange + 1e-9)
    .sort((a, b) => Math.abs(b.to - b.from) - Math.abs(a.to - a.from));
  if (changes.length === 0) return null;

  // The sentence is about the group that gains the most, or failing one, the group that loses the most.
  const lead = changes.find(({ from, to }) => to > from) ?? changes[0];
  const high = rated.filter((row) =>
    row.snapshot.score.groups.some((group) => group.id === lead.key && !group.missing && group.score > HIGH_SCORE),
  );
  return {
    userId,
    jobId,
    kind: 'score_weight',
    target: 'weights',
    diff: { changes, set: { groups: Object.fromEntries(changes.map(({ key, to }) => [key, to])) } },
    evidence: {
      code: 'verdictWeights',
      group: lead.key,
      above: HIGH_SCORE,
      high: high.length,
      highYes: high.filter((row) => row.verdict === 'explore').length,
      ...evidenceOf(rated),
      listingIds: [],
    },
    source: 'regression',
  };
}
