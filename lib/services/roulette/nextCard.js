/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * Which card comes next. Pure: the caller brings the candidates and the dice.
 *
 * @typedef {Object} Candidate
 * @property {string} id
 * @property {number|null} score The household score.
 * @property {number|null} off How far outside the filters, as a share; null for a listing inside them.
 * @property {boolean} ratedByOther Whether somebody else of the household has rated it.
 */

/** How often a card comes from outside the filters, when there are any. */
export const EXPLORE_SHARE = 0.2;

/** Keeps a listing right at the limit from outweighing every other one. */
const CLOSENESS_FLOOR = 0.02;

const byScore = (a, b) => (b.score ?? -1) - (a.score ?? -1) || (a.id < b.id ? -1 : 1);

/**
 * Listings somebody else already rated come first, so a disagreement surfaces while both remember the
 * home. After that four cards in five are the best one left inside the filters, and the fifth is drawn
 * from outside them, the closer to the limit the likelier.
 *
 * @param {Candidate[]} candidates Not rated by this person yet.
 * @param {() => number} [random] 0 to 1, as `Math.random`.
 * @returns {Candidate|null}
 */
export function pickNextCard(candidates, random = Math.random) {
  const awaited = candidates.filter((candidate) => candidate.ratedByOther);
  if (awaited.length > 0) return [...awaited].sort(byScore)[0];

  const inside = candidates.filter((candidate) => candidate.off == null);
  const outside = candidates.filter((candidate) => candidate.off != null);
  if (outside.length === 0 || (inside.length > 0 && random() >= EXPLORE_SHARE)) {
    return [...inside].sort(byScore)[0] ?? null;
  }

  const weights = outside.map((candidate) => 1 / (candidate.off + CLOSENESS_FLOOR));
  let draw = random() * weights.reduce((sum, weight) => sum + weight, 0);
  for (let i = 0; i < outside.length; i++) {
    draw -= weights[i];
    if (draw < 0) return outside[i];
  }
  return outside[outside.length - 1];
}
