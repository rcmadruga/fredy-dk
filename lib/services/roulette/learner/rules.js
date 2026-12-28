/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { METRICS } from '../../score/metrics/index.js';
import { matchesExcludedLocation, compileExcludedLocations } from '../../../utils/excludedLocations.js';
import { THRESHOLDS, evidenceOf, hasReason, percentile, postcodeOf, roundMoney } from './evidence.js';

/**
 * Reasons into proposals, without any model: each reason points at a part of the score, and the listings
 * that got it show where this person's line is.
 *
 * Only "not interested" counts here. A reason on a listing worth exploring says what is wrong with a home
 * they would still go and see, which is the opposite of a line being crossed.
 *
 * @typedef {import('../feedbackStorage.js').Feedback} Feedback
 * @typedef {import('../proposalStorage.js').Draft} Draft
 */

/** The metrics whose worst value a reason can move. The first of a list that has something to say is used. */
const TARGET_RULES = [
  { reason: 'tooExpensive', keys: ['money.budget', 'money.value'] },
  { reason: 'tooSmall', keys: ['home.size'] },
  { reason: 'tooFar', keys: ['work.commute'] },
  { reason: 'tooMuchWork', keys: ['home.newBuild'] },
];

const DESCRIPTORS = new Map(METRICS.map((metric) => [`${metric.group}.${metric.id}`, metric]));

/** How finely each unit is rounded. */
function roundTarget(value, unit) {
  if (unit === 'ratio') return Math.round(value * 100) / 100;
  if (unit === 'eurPerM2') return roundMoney(value, 'up');
  return Math.round(value);
}

/**
 * The target a metric is scored against for this person now: their or the job's own, else the default the
 * newest rating was scored with.
 */
function currentTarget(key, config, rows) {
  const own = config?.targets?.[key];
  const seen = rows.map((row) => row.snapshot.metrics?.[key]).find((metric) => metric?.worst != null);
  const ideal = own?.ideal ?? seen?.ideal;
  const worst = own?.worst ?? seen?.worst;
  return ideal == null || worst == null ? null : { ideal, worst };
}

/**
 * Move a metric's worst value to where the flagged listings begin.
 *
 * @returns {Draft|null}
 */
function targetProposal({ key, reason, rows, config, userId, jobId }) {
  const metric = DESCRIPTORS.get(key);
  const lower = metric.direction === 'lower';
  const rawOf = (row) => row.snapshot.metrics?.[key]?.raw ?? null;
  const flagged = rows
    .filter((row) => row.verdict === 'pass' && hasReason(row, reason) && rawOf(row) != null)
    .slice(0, THRESHOLDS.window);
  const target = currentTarget(key, config, rows);
  if (flagged.length < THRESHOLDS.flagged || target == null) return null;

  // One that already scores 0 says nothing about where the line should be.
  const agreeing = flagged.filter((row) => (lower ? rawOf(row) < target.worst : rawOf(row) > target.worst));
  if (agreeing.length < THRESHOLDS.agreeing) return null;

  const worst = roundTarget(percentile(flagged.map(rawOf), lower ? 0.25 : 0.75), metric.unit);
  const tightens = lower ? worst < target.worst : worst > target.worst;
  if (worst <= 0 || !tightens || Math.abs(worst - target.worst) < THRESHOLDS.change * Math.abs(target.worst)) {
    return null;
  }
  // As many homes they liked lie past the new line as homes they turned down for it: that is no line.
  const liked = rows.filter(
    (row) => row.verdict === 'explore' && rawOf(row) != null && (lower ? rawOf(row) > worst : rawOf(row) < worst),
  );
  if (liked.length >= agreeing.length) return null;

  // The ideal moves along when the new worst passes it, keeping its distance.
  const passed = lower ? worst <= target.ideal : worst >= target.ideal;
  const ideal = passed ? Math.round((target.ideal * worst * 100) / target.worst) / 100 : target.ideal;
  if (ideal === worst) return null;

  // Only a price per m² needs telling which money it is in.
  const currency = metric.unit === 'eurPerM2' ? { currency: flagged[0].snapshot.listing?.currency } : {};
  const change = (field, from, to) => ({ type: 'target', key, field, unit: metric.unit, ...currency, from, to });
  return {
    userId,
    jobId,
    kind: 'score_target',
    target: `target:${key}`,
    diff: {
      changes: [change('worst', target.worst, worst), ...(passed ? [change('ideal', target.ideal, ideal)] : [])],
      set: { targets: { [key]: { ideal, worst } } },
    },
    evidence: { code: 'reasonTarget', reason, flagged: flagged.length, ...evidenceOf(agreeing) },
    source: 'rules',
  };
}

/**
 * Raise weights, because what a reason complains about was visible in the score and did not count enough.
 *
 * Unlike a target, raising is a step and not a place, so the ratings that carried an accepted step must
 * not carry the next one: only what was rated after it counts.
 *
 * @returns {Draft|null}
 */
function weightProposal({ reason, section, keys, target, agrees, rows, config, userId, jobId, acceptedAt }) {
  const flagged = rows
    .filter((row) => row.verdict === 'pass' && hasReason(row, reason) && row.createdAt > (acceptedAt.get(target) ?? 0))
    .slice(0, THRESHOLDS.window);
  const agreeing = flagged.filter(agrees);
  if (flagged.length < THRESHOLDS.flagged || agreeing.length < THRESHOLDS.agreeing) return null;

  const changes = keys
    .map((key) => {
      const fallback = section === 'metrics' ? (DESCRIPTORS.get(key).defaultWeight ?? 1) : 1;
      const from = config?.[section]?.[key] ?? fallback;
      return {
        type: section === 'metrics' ? 'metric' : 'group',
        key,
        from,
        to: Math.min(from + THRESHOLDS.weightStep, THRESHOLDS.maxWeight),
      };
    })
    // Switched off by hand stays off.
    .filter(({ from, to }) => from > 0 && to > from);
  if (changes.length === 0) return null;
  return {
    userId,
    jobId,
    kind: 'score_weight',
    target,
    diff: { changes, set: { [section]: Object.fromEntries(changes.map(({ key, to }) => [key, to])) } },
    evidence: { code: 'reasonWeight', reason, flagged: flagged.length, ...evidenceOf(agreeing) },
    source: 'rules',
  };
}

const metricOf = (row, key) => row.snapshot.metrics?.[key];
const groupOf = (row, id) => row.snapshot.score?.groups?.find((group) => group.id === id);

/**
 * What one person's reasons say about their score of one job.
 *
 * @param {Object} params
 * @param {Feedback[]} params.rows Their verdicts on the job, newest first.
 * @param {import('../../score/config.js').ScoreConfig|null} params.config What they are scored with now.
 * @param {string} params.userId
 * @param {string} params.jobId
 * @param {Map<string, number>} [params.acceptedAt] When a proposal per target was last accepted.
 * @returns {Draft[]}
 */
export function scoreProposals({ rows, config, userId, jobId, acceptedAt = new Map() }) {
  const shared = { rows, config, userId, jobId, acceptedAt };
  const proposals = TARGET_RULES.map(({ reason, keys }) => {
    for (const key of keys) {
      const proposal = targetProposal({ ...shared, reason, key });
      if (proposal != null) return proposal;
    }
    return null;
  });

  proposals.push(
    weightProposal({
      ...shared,
      reason: 'tooMuchWork',
      section: 'metrics',
      keys: ['home.upkeep', 'home.newBuild'],
      target: 'weight:home.work',
      agrees: (row) => {
        const home = groupOf(row, 'home')?.score;
        return ['home.upkeep', 'home.newBuild'].some((key) => {
          const metric = metricOf(row, key);
          return metric != null && !metric.missing && metric.score != null && home != null && metric.score < home;
        });
      },
    }),
  );
  // From the regression's first rating on, the group weights are its business.
  if (rows.length < THRESHOLDS.regressionRatings) {
    proposals.push(
      weightProposal({
        ...shared,
        reason: 'badArea',
        section: 'groups',
        keys: ['area'],
        target: 'weight:area',
        agrees: (row) => {
          const area = groupOf(row, 'area');
          const total = row.snapshot.score?.total;
          return area?.score != null && !area.missing && total != null && area.score < total;
        },
      }),
    );
  }
  return proposals.filter((proposal) => proposal != null);
}

/**
 * Leave out a postcode the household keeps turning down for its area and never liked a home in.
 *
 * @param {Object} params
 * @param {Feedback[]} params.rows Everybody's verdicts on the job, newest first.
 * @param {{id: string, excludedLocations?: string[]}} params.job
 * @returns {Draft[]}
 */
export function placeProposals({ rows, job }) {
  const bad = rows.filter((row) => row.verdict === 'pass' && hasReason(row, 'badArea'));
  if (bad.length < THRESHOLDS.flagged) return [];
  const excluded = compileExcludedLocations(job.excludedLocations);
  const byPostcode = Map.groupBy(bad, (row) => postcodeOf(row.snapshot.listing?.address));
  byPostcode.delete(null);
  const liked = new Set(
    rows.filter((row) => row.verdict === 'explore').map((row) => postcodeOf(row.snapshot.listing?.address)),
  );

  return [...byPostcode]
    .filter(
      ([postcode, flagged]) =>
        flagged.length >= THRESHOLDS.agreeing && !liked.has(postcode) && !matchesExcludedLocation(postcode, excluded),
    )
    .map(([postcode, flagged]) => ({
      userId: null,
      jobId: job.id,
      kind: 'excluded_location',
      target: `place:${postcode}`,
      diff: {
        changes: [{ type: 'place', key: postcode, from: null, to: postcode }],
        set: { excludedLocations: [postcode] },
      },
      evidence: { code: 'reasonPlace', reason: 'badArea', place: postcode, ...evidenceOf(flagged) },
      source: 'rules',
    }));
}
