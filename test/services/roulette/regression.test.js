/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, expect, it } from 'vitest';
import { fitLogistic, weightProposalFromVerdicts } from '../../../lib/services/roulette/learner/regression.js';

const GROUPS = ['money', 'home', 'area'];

/** Scores spread over 0 to 100, the same on every run. */
const scoreAt = (i, k) => (i * 37 + k * 53 + i * k * 11) % 101;

/** A rater whose answer only depends on `decide`. */
function ratings(count, decide, extra = {}) {
  return Array.from({ length: count }, (_, i) => {
    const scores = Object.fromEntries(GROUPS.map((id, k) => [id, scoreAt(i, k)]));
    return {
      id: `f${i}`,
      listingId: `l${i}`,
      userId: 'ana',
      verdict: decide(scores, i) ? 'explore' : 'pass',
      reasons: [],
      snapshot: { score: { groups: GROUPS.map((id) => ({ id, score: scores[id], missing: false, off: false })) } },
      ...extra,
    };
  });
}

const propose = (rows, { jobConfig = null, config = jobConfig } = {}) =>
  weightProposalFromVerdicts({ rows, jobConfig, config, userId: 'ana', jobId: 'job' });
const weightOf = (proposal, id) => proposal.diff.set.groups[id] ?? 1;

describe('fitLogistic', () => {
  it('stays at the prior without data', () => {
    expect(fitLogistic([], [], [1, 2])).toEqual([1, 2]);
  });

  it('stays finite on answers one feature separates perfectly', () => {
    const features = Array.from({ length: 200 }, (_, i) => [i / 100 - 1]);
    const [weight] = fitLogistic(
      features,
      features.map(([x]) => (x > 0 ? 1 : 0)),
      [1],
    );
    expect(weight).toBeGreaterThan(2);
    expect(weight).toBeLessThan(50);
  });
});

describe('weights from verdicts', () => {
  it('finds the group a rater decides by', () => {
    const proposal = propose(ratings(60, (scores) => scores.area > 50));
    expect(weightOf(proposal, 'area')).toBeGreaterThan(1.5);
    expect(weightOf(proposal, 'money')).toBeLessThan(0.8);
    expect(proposal.evidence).toMatchObject({ code: 'verdictWeights', group: 'area', above: 70, count: 60 });
    expect(proposal.evidence.highYes).toBe(proposal.evidence.high);
  });

  it('keeps the sum of the weights, so only the balance moves', () => {
    const proposal = propose(ratings(60, (scores) => scores.area > 50));
    const sum = GROUPS.reduce((total, id) => total + weightOf(proposal, id), 0);
    expect(Math.abs(sum - 3)).toBeLessThan(0.35);
  });

  it('says nothing under twenty ratings, or with one kind of answer', () => {
    expect(propose(ratings(19, (scores) => scores.area > 50))).toBeNull();
    expect(propose(ratings(60, () => true))).toBeNull();
  });

  it('moves further on more of the same evidence', () => {
    const few = propose(ratings(20, (scores) => scores.area > 50));
    const many = propose(ratings(100, (scores) => scores.area > 50));
    expect(weightOf(many, 'area')).toBeGreaterThan(weightOf(few, 'area'));
  });

  it('has nothing left to say once it was accepted', () => {
    const rows = ratings(60, (scores) => scores.area > 50);
    const { groups } = propose(rows).diff.set;
    expect(propose(rows, { jobConfig: null, config: { groups } })).toBeNull();
  });

  it('leaves a group that is switched off alone', () => {
    const rows = ratings(60, (scores) => scores.area > 50);
    const proposal = propose(rows, { jobConfig: { groups: { money: 0 } } });
    expect(proposal?.diff.set.groups).not.toHaveProperty('money');
  });
});
