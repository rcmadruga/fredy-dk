/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, expect, it } from 'vitest';
import { limitProposals } from '../../../lib/services/roulette/learner/exploration.js';

let serial = 0;
const row = (verdict, listing, { reasons = [], userId = 'ana', commute } = {}) => {
  serial += 1;
  return {
    id: `f${serial}`,
    listingId: `l${serial}`,
    userId,
    verdict,
    reasons,
    snapshot: {
      listing: { currency: 'DKK', price: null, size: null, ...listing },
      metrics: commute == null ? {} : { 'work.commute': { raw: commute } },
    },
  };
};
const liked = (price, extra) => row('explore', { price }, extra);
const tooExpensive = (price) => row('pass', { price }, { reasons: ['tooExpensive'] });
const job = { id: 'job', specFilter: { maxPrice: 6000000, minSize: 100 } };
const propose = (rows, extra = {}) => limitProposals({ rows, job, ...extra });

describe('limits from the cards around them', () => {
  it('raises the max price to cover three liked homes past it', () => {
    const [proposal] = propose([liked(6200000), liked(6480000, { userId: 'bo' }), liked(6300000)]);
    expect(proposal).toMatchObject({
      userId: null,
      kind: 'filter',
      target: 'limit:maxPrice',
      diff: {
        changes: [{ key: 'maxPrice', unit: 'money', currency: 'DKK', from: 6000000, to: 6500000 }],
        set: { specFilter: { maxPrice: 6500000 } },
      },
      evidence: { code: 'likedOutside', homes: 3, furthest: 0.08, userIds: ['ana', 'bo'] },
    });
  });

  it('counts a home two people liked once', () => {
    const [first, second] = [liked(6200000), liked(6300000)];
    expect(propose([first, second, { ...first, id: 'other', userId: 'bo' }])).toEqual([]);
  });

  it('counts only homes past the limit as it is now', () => {
    const rows = [liked(6200000), liked(6300000), liked(6400000)];
    expect(propose(rows, { job: { id: 'job', specFilter: { maxPrice: 6500000 } } })).toEqual([]);
  });

  it('lowers the max price when homes close to it are too expensive', () => {
    const [proposal] = propose([tooExpensive(5500000), tooExpensive(5600000), tooExpensive(5700000)]);
    expect(proposal.diff.set).toEqual({ specFilter: { maxPrice: 5550000 } });
    expect(proposal.evidence.code).toBe('refusedInside');
  });

  it('never lowers it past a home somebody liked', () => {
    const rows = [tooExpensive(5500000), tooExpensive(5600000), tooExpensive(5700000)];
    expect(propose([...rows, liked(5950000, { userId: 'bo' })])).toEqual([]);
  });

  it('lowers it further when most flagged homes pass the filter', () => {
    const rows = [4000000, 4100000, 4200000, 4300000].map(tooExpensive);
    expect(propose(rows)[0].diff.set.specFilter.maxPrice).toBe(4100000);
  });

  it('says nothing when the household pulls both ways', () => {
    const wider = [liked(6200000), liked(6300000), liked(6400000)];
    expect(propose([...wider, tooExpensive(5500000), tooExpensive(5600000), tooExpensive(5700000)])).toEqual([]);
  });

  it('works on the smallest size the other way round', () => {
    const small = [92, 95, 97].map((size) => row('explore', { size }));
    expect(propose(small)[0].diff.set).toEqual({ specFilter: { minSize: 92 } });
    const tooSmall = [105, 108, 110].map((size) => row('pass', { size }, { reasons: ['tooSmall'] }));
    expect(propose(tooSmall)[0].diff.set).toEqual({ specFilter: { minSize: 109 } });
  });

  it('works on the commute limit of the address the score measures to', () => {
    const rows = [42, 44, 47].map((commute) => row('explore', {}, { commute }));
    const commuteJob = { id: 'job', commuteFilter: { limits: { Work: 40 } } };
    const [proposal] = limitProposals({ rows, job: commuteJob, commuteLabel: 'Work' });
    expect(proposal.diff.set).toEqual({ commuteLimits: { Work: 47 } });
    expect(limitProposals({ rows, job: commuteJob, commuteLabel: null })).toEqual([]);
  });

  it('has nothing to say about a job without limits', () => {
    expect(propose([liked(1), liked(2), liked(3)], { job: { id: 'job' } })).toEqual([]);
  });
});
