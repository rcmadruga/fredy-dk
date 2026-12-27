/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, expect, it } from 'vitest';
import { percentile, postcodeOf, roundMoney } from '../../../lib/services/roulette/learner/evidence.js';
import { placeProposals, scoreProposals } from '../../../lib/services/roulette/learner/rules.js';

let serial = 0;

/** A verdict with a snapshot holding only what a test names. */
function verdict({ verdict = 'pass', reasons = [], metrics = {}, groups = [], total = 60, address, ...extra } = {}) {
  serial += 1;
  return {
    id: `f${serial}`,
    listingId: `l${serial}`,
    userId: 'ana',
    jobId: 'job',
    verdict,
    reasons,
    noteTags: null,
    createdAt: serial,
    snapshot: { score: { total, groups }, metrics, listing: { address } },
    ...extra,
  };
}

const metric = (raw, ideal, worst, extra = {}) => ({ raw, score: 50, ideal, worst, missing: raw == null, ...extra });
const flagged = (reason, key, values, ideal, worst) =>
  values.map((raw) => verdict({ reasons: [reason], metrics: { [key]: metric(raw, ideal, worst) } }));
const propose = (rows, extra = {}) => scoreProposals({ rows, config: null, userId: 'ana', jobId: 'job', ...extra });

describe('helpers', () => {
  it('interpolates percentiles', () => {
    expect(percentile([4, 1, 3, 2], 0.25)).toBe(1.75);
    expect(percentile([5], 0.75)).toBe(5);
  });

  it('rounds money to a figure somebody would type', () => {
    expect(roundMoney(6482113, 'up')).toBe(6500000);
    expect(roundMoney(6500000, 'up')).toBe(6500000);
    expect(roundMoney(6482113, 'down')).toBe(6450000);
    expect(roundMoney(1234, 'up')).toBe(1250);
    expect(roundMoney(7, 'up')).toBe(7);
  });

  it('finds the postcode in front of the town, not a house number', () => {
    expect(postcodeOf('Hovedvejen 1234, 2600 Glostrup')).toBe('2600');
    expect(postcodeOf('10115 Berlin')).toBe('10115');
    expect(postcodeOf('Hovedvejen 12')).toBeNull();
    expect(postcodeOf(null)).toBeNull();
  });
});

describe('targets from reasons', () => {
  it('moves the commute to where "too far" begins', () => {
    const [proposal, ...rest] = propose(flagged('tooFar', 'work.commute', [44, 46, 48, 58], 20, 60));
    expect(rest).toEqual([]);
    expect(proposal).toMatchObject({
      kind: 'score_target',
      target: 'target:work.commute',
      userId: 'ana',
      diff: { set: { targets: { 'work.commute': { ideal: 20, worst: 46 } } } },
      evidence: { reason: 'tooFar', flagged: 4, count: 4 },
    });
    expect(proposal.diff.changes).toEqual([
      { type: 'target', key: 'work.commute', field: 'worst', unit: 'min', from: 60, to: 46 },
    ]);
  });

  it('moves the size up, the other way round', () => {
    const [proposal] = propose(flagged('tooSmall', 'home.size', [80, 84, 90, 92], 160, 70));
    expect(proposal.diff.set.targets['home.size']).toEqual({ ideal: 160, worst: 91 });
  });

  it('says nothing under four flagged listings, or three that agree', () => {
    expect(propose(flagged('tooFar', 'work.commute', [40, 40, 40], 20, 60))).toEqual([]);
    expect(propose(flagged('tooFar', 'work.commute', [40, 40, 65, 70], 20, 60))).toEqual([]);
  });

  it('says nothing about a change under a tenth', () => {
    expect(propose(flagged('tooFar', 'work.commute', [56, 57, 58, 59], 20, 60))).toEqual([]);
  });

  it('says nothing when homes past the line were liked just as often', () => {
    const liked = [50, 52, 54, 55].map((raw) =>
      verdict({ verdict: 'explore', metrics: { 'work.commute': metric(raw, 20, 60) } }),
    );
    expect(propose([...liked, ...flagged('tooFar', 'work.commute', [44, 46, 48, 50], 20, 60)])).toEqual([]);
  });

  it('ignores a reason given on a home worth exploring', () => {
    const rows = flagged('tooFar', 'work.commute', [40, 40, 40, 40], 20, 60).map((row) => ({
      ...row,
      verdict: 'explore',
    }));
    expect(propose(rows)).toEqual([]);
  });

  it('counts a reason the LLM read out of a note', () => {
    const rows = flagged('tooFar', 'work.commute', [44, 46, 48, 58], 20, 60).map((row) => ({
      ...row,
      reasons: [],
      noteTags: { reasons: ['tooFar'], tags: [] },
    }));
    expect(propose(rows)).toHaveLength(1);
  });

  it('takes the ideal along when the worst passes it', () => {
    const [proposal] = propose(flagged('tooFar', 'work.commute', [15, 15, 15, 15], 20, 60));
    expect(proposal.diff.set.targets['work.commute']).toEqual({ ideal: 5, worst: 15 });
    expect(proposal.diff.changes.map((change) => change.field)).toEqual(['worst', 'ideal']);
  });

  it('starts from the target in force, not the one of the time of rating', () => {
    const rows = flagged('tooFar', 'work.commute', [44, 46, 48, 58], 20, 60);
    expect(propose(rows, { config: { targets: { 'work.commute': { ideal: 20, worst: 46 } } } })).toEqual([]);
  });

  it('uses the price per m² when the budget has nothing to say', () => {
    const [proposal] = propose(flagged('tooExpensive', 'money.value', [40000, 41000, 42000, 43000], 30000, 60000));
    expect(proposal.target).toBe('target:money.value');
  });
});

describe('weights from reasons', () => {
  const badArea = (count, area = 30, total = 60) =>
    Array.from({ length: count }, () =>
      verdict({ reasons: ['badArea'], total, groups: [{ id: 'area', score: area, missing: false, off: false }] }),
    );

  it('raises the area where it scored below the rest', () => {
    const [proposal] = propose(badArea(4));
    expect(proposal).toMatchObject({ target: 'weight:area', diff: { set: { groups: { area: 1.5 } } } });
  });

  it('leaves it alone where the score never saw the bad area', () => {
    expect(propose(badArea(4, 80))).toEqual([]);
  });

  it('needs new ratings after an accepted step', () => {
    const rows = badArea(4);
    const config = { groups: { area: 1.5 } };
    const acceptedAt = new Map([['weight:area', rows.at(-1).createdAt]]);
    expect(propose(rows, { config, acceptedAt })).toEqual([]);
    expect(propose([...badArea(4), ...rows], { config, acceptedAt })[0].diff.set.groups.area).toBe(2);
  });

  it('never goes past the slider, nor switches on what is off', () => {
    expect(propose(badArea(4), { config: { groups: { area: 3 } } })).toEqual([]);
    expect(propose(badArea(4), { config: { groups: { area: 0 } } })).toEqual([]);
  });

  it('leaves the group weights to the regression from twenty ratings on', () => {
    expect(propose(badArea(20))).toEqual([]);
  });

  it('raises upkeep and age for "too much work"', () => {
    const rows = Array.from({ length: 4 }, () =>
      verdict({
        reasons: ['tooMuchWork'],
        groups: [{ id: 'home', score: 60, missing: false, off: false }],
        metrics: { 'home.upkeep': metric(1, 0, 3, { score: 20 }) },
      }),
    );
    const proposal = propose(rows).find((entry) => entry.target === 'weight:home.work');
    expect(Object.keys(proposal.diff.set.metrics).sort()).toEqual(['home.newBuild', 'home.upkeep']);
  });
});

describe('places', () => {
  const at = (postcode, extra = {}) => verdict({ reasons: ['badArea'], address: `Vej 1, ${postcode} By`, ...extra });
  const job = { id: 'job', excludedLocations: [] };

  it('leaves out a postcode turned down again and again', () => {
    const proposals = placeProposals({ rows: [at(2600), at(2600), at(2600), at(2100)], job });
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      userId: null,
      kind: 'excluded_location',
      diff: { set: { excludedLocations: ['2600'] } },
      evidence: { count: 3 },
    });
  });

  it('keeps one somebody liked a home in, and one already left out', () => {
    const rows = [at(2600), at(2600), at(2600), at(2100)];
    expect(placeProposals({ rows: [...rows, at(2600, { verdict: 'explore' })], job })).toEqual([]);
    expect(placeProposals({ rows, job: { ...job, excludedLocations: ['2600'] } })).toEqual([]);
  });
});
