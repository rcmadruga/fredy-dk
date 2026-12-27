/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * What the learner asks of the evidence before it proposes anything, in one place. Every number here
 * trades a suggestion that comes late against one that comes for no reason.
 */
export const THRESHOLDS = Object.freeze({
  /** Listings that must carry a reason before its rule looks at them. */
  flagged: 4,
  /** How many of those must point the same way. */
  agreeing: 3,
  /** The smallest change of a score target or limit worth proposing, as a share of what it is now. */
  change: 0.1,
  /** Only the newest ones count, so an opinion from last spring stops arguing. */
  window: 12,
  /** Cards outside a limit somebody must like before it is widened, or near it that they must not before it is tightened. */
  exploration: 3,
  /** "Near the limit": within this share of it. */
  near: 0.15,
  /** The smallest change of a limit that cards around it can argue for. They are close to it, so this is small. */
  limitChange: 0.03,
  /** Ratings before the regression speaks. */
  regressionRatings: 20,
  /** Of each verdict: a regression with only one kind of answer learns nothing. */
  regressionPerVerdict: 3,
  /** The smallest move of a group weight worth proposing. */
  weightChange: 0.2,
  /** How much a rule raises a weight. */
  weightStep: 0.5,
  /** The largest weight ever proposed, the end of the slider in the job form. */
  maxWeight: 3,
  /** The smallest one. Never 0, which would switch the group off, and that is for the person to do. */
  minWeight: 0.1,
});

/**
 * The value at a fraction of a list, interpolating between neighbours.
 *
 * @param {number[]} values In any order, not empty.
 * @param {number} fraction 0 to 1.
 * @returns {number}
 */
export function percentile(values, fraction) {
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

/**
 * Round to a figure a person would have typed: 6.482.113 becomes 6.500.000.
 *
 * @param {number} value Above 0.
 * @param {'up'|'down'} towards
 * @returns {number}
 */
export function roundMoney(value, towards) {
  const step = Math.max(1, 10 ** (Math.floor(Math.log10(value)) - 1) / 2);
  // The nudge keeps a value already on a step there despite the division.
  return towards === 'up' ? Math.ceil(value / step - 1e-9) * step : Math.floor(value / step + 1e-9) * step;
}

/**
 * Whether a verdict carries a reason, picked by the person or read out of their note.
 *
 * @param {import('../feedbackStorage.js').Feedback} feedback
 * @param {string} reason
 * @returns {boolean}
 */
export const hasReason = (feedback, reason) =>
  feedback.reasons.includes(reason) || (feedback.noteTags?.reasons ?? []).includes(reason);

/**
 * The part of a proposal's evidence every kind has.
 *
 * @param {import('../feedbackStorage.js').Feedback[]} rows The ratings that carry it.
 * @returns {{count: number, listingIds: string[], userIds: string[]}}
 */
export const evidenceOf = (rows) => ({
  count: rows.length,
  // Enough for the row of pictures on the card.
  listingIds: rows
    .map((row) => row.listingId)
    .filter(Boolean)
    .slice(0, 4),
  userIds: [...new Set(rows.map((row) => row.userId))].sort(),
});

/**
 * The postcode of an address: the last four or five digits in front of a place name.
 *
 * @param {string|null|undefined} address
 * @returns {string|null}
 */
export function postcodeOf(address) {
  const matches = [...String(address ?? '').matchAll(/(?<![\p{L}\p{N}])(\d{4,5})\s+(?=\p{Lu})/gu)];
  return matches.at(-1)?.[1] ?? null;
}
