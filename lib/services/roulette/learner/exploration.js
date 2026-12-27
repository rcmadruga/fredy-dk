/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { THRESHOLDS, evidenceOf, hasReason, percentile, roundMoney } from './evidence.js';

/**
 * A job's limits, from the cards around them: homes liked past a limit argue for widening it, homes turned
 * down close to it for tightening it. The limits are shared, so everybody's verdicts count together.
 *
 * @typedef {import('../feedbackStorage.js').Feedback} Feedback
 * @typedef {import('../proposalStorage.js').Draft} Draft
 *
 * @typedef {Object} Limit
 * @property {'maxPrice'|'minSize'|'commute'} key
 * @property {boolean} ceiling Whether it is the most (price, minutes) or the least (size) allowed.
 * @property {string} reason The reason that complains about it.
 * @property {string} unit
 * @property {number} bound `NaN` when the job sets none.
 * @property {(row: Feedback) => number|null} valueOf
 * @property {(bound: number) => Object} set What accepting writes.
 */

/**
 * @param {{specFilter?: Object|null, commuteFilter?: {limits?: Record<string, number>}|null}} job
 * @param {string|null} commuteLabel The address the commute in the score is measured to.
 * @returns {Limit[]}
 */
function limitsOf(job, commuteLabel) {
  return [
    {
      key: 'maxPrice',
      ceiling: true,
      reason: 'tooExpensive',
      unit: 'money',
      bound: Number(job.specFilter?.maxPrice),
      valueOf: (row) => row.snapshot.listing?.price ?? null,
      set: (maxPrice) => ({ specFilter: { maxPrice } }),
    },
    {
      key: 'minSize',
      ceiling: false,
      reason: 'tooSmall',
      unit: 'm2',
      bound: Number(job.specFilter?.minSize),
      valueOf: (row) => row.snapshot.listing?.size ?? null,
      set: (minSize) => ({ specFilter: { minSize } }),
    },
    {
      key: 'commute',
      ceiling: true,
      reason: 'tooFar',
      unit: 'min',
      bound: commuteLabel == null ? NaN : Number(job.commuteFilter?.limits?.[commuteLabel]),
      valueOf: (row) => row.snapshot.metrics?.['work.commute']?.raw ?? null,
      set: (minutes) => ({ commuteLimits: { [commuteLabel]: minutes } }),
    },
  ];
}

/** Rounded away from the listings the limit has to let through. */
const roundLimit = (value, { ceiling, unit }) => {
  const towards = ceiling ? 'up' : 'down';
  if (unit === 'money') return roundMoney(value, towards);
  return ceiling ? Math.ceil(value) : Math.floor(value);
};

/**
 * @param {Limit} limit
 * @param {Feedback[]} rows Verdicts with a value for this limit, newest first.
 * @returns {{to: number, code: string, rows: Feedback[], extra?: Object}|null}
 */
function widened(limit, rows) {
  const outside = (row) => (limit.ceiling ? limit.valueOf(row) > limit.bound : limit.valueOf(row) < limit.bound);
  const liked = rows.filter((row) => row.verdict === 'explore' && outside(row));
  // The same home liked by two people is one home.
  const homes = new Set(liked.map((row) => row.listingId ?? row.id));
  const refused = rows.filter((row) => row.verdict === 'pass' && hasReason(row, limit.reason) && outside(row));
  if (homes.size < THRESHOLDS.exploration || refused.length >= liked.length) return null;
  const values = liked.map(limit.valueOf);
  const furthest = limit.ceiling ? Math.max(...values) : Math.min(...values);
  return {
    to: roundLimit(furthest, limit),
    code: 'likedOutside',
    rows: liked,
    extra: { homes: homes.size, furthest: Math.round((Math.abs(furthest - limit.bound) / limit.bound) * 100) / 100 },
  };
}

/**
 * @param {Limit} limit
 * @param {Feedback[]} rows
 * @returns {{to: number, code: string, rows: Feedback[]}|null}
 */
function tightened(limit, rows) {
  const { ceiling, bound, valueOf } = limit;
  const inside = rows.filter((row) => (ceiling ? valueOf(row) <= bound : valueOf(row) >= bound));
  const refused = rows
    .filter((row) => row.verdict === 'pass' && hasReason(row, limit.reason))
    .slice(0, THRESHOLDS.window);
  const refusedInside = refused.filter((row) => inside.includes(row));
  const near = refusedInside.filter((row) => Math.abs(valueOf(row) - bound) <= THRESHOLDS.near * bound);

  // Most of what was flagged passes the limit: the limit is not where they draw the line.
  const most =
    refused.length >= THRESHOLDS.flagged &&
    refusedInside.length >= THRESHOLDS.agreeing &&
    refusedInside.length > refused.length / 2;
  const [evidence, smallest] = most
    ? [refusedInside, THRESHOLDS.change]
    : near.length >= THRESHOLDS.exploration
      ? [near, THRESHOLDS.limitChange]
      : [null, 0];
  if (evidence == null) return null;

  // Never past a home somebody of the household liked.
  const liked = inside.filter((row) => row.verdict === 'explore').map(valueOf);
  const line = percentile(evidence.map(valueOf), ceiling ? 0.25 : 0.75);
  const to = roundLimit(ceiling ? Math.max(line, ...liked) : Math.min(line, ...liked), limit);
  const change = (ceiling ? bound - to : to - bound) / bound;
  return change < smallest ? null : { to, code: 'refusedInside', rows: evidence };
}

/**
 * What the household's verdicts say about a job's limits.
 *
 * @param {Object} params
 * @param {Feedback[]} params.rows Everybody's verdicts on the job, newest first.
 * @param {{id: string, specFilter?: Object|null, commuteFilter?: Object|null}} params.job
 * @param {string|null} [params.commuteLabel]
 * @returns {Draft[]}
 */
export function limitProposals({ rows, job, commuteLabel = null }) {
  const proposals = [];
  for (const limit of limitsOf(job, commuteLabel)) {
    if (!(limit.bound > 0)) continue;
    const valued = rows.filter((row) => limit.valueOf(row) != null);
    const wider = widened(limit, valued);
    // A limit that is both too wide and too narrow is a disagreement, not a suggestion.
    const tighter = tightened(limit, valued);
    const move = wider == null ? tighter : tighter == null ? wider : null;
    if (move == null || move.to === limit.bound) continue;
    const currency = valued.find((row) => row.snapshot.listing?.currency)?.snapshot.listing.currency;
    proposals.push({
      userId: null,
      jobId: job.id,
      kind: 'filter',
      target: `limit:${limit.key}`,
      diff: {
        changes: [
          {
            type: 'limit',
            key: limit.key,
            unit: limit.unit,
            ...(limit.unit === 'money' ? { currency } : {}),
            ...(limit.key === 'commute' ? { label: commuteLabel } : {}),
            from: limit.bound,
            to: move.to,
          },
        ],
        set: limit.set(move.to),
      },
      evidence: { code: move.code, reason: limit.reason, ...move.extra, ...evidenceOf(move.rows) },
      source: 'rules',
    });
  }
  return proposals;
}
