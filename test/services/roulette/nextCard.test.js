/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, expect, it } from 'vitest';
import { EXPLORE_SHARE, pickNextCard } from '../../../lib/services/roulette/nextCard.js';

/** A seeded generator (mulberry32), so every run draws the same cards. */
function seeded(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const card = (id, extra = {}) => ({ id, score: 50, off: null, ratedByOther: false, ...extra });

describe('pickNextCard', () => {
  it('has nothing to show without candidates', () => {
    expect(pickNextCard([])).toBeNull();
  });

  it('shows what somebody else rated first, whatever its score', () => {
    const cards = [card('best', { score: 90 }), card('awaited', { score: 10, ratedByOther: true })];
    expect(pickNextCard(cards, () => 0.99).id).toBe('awaited');
  });

  it('takes the best score inside the filters, one without a score last', () => {
    const cards = [card('none', { score: null }), card('low', { score: 20 }), card('high', { score: 80 })];
    expect(pickNextCard(cards, () => 0.99).id).toBe('high');
    expect(pickNextCard([cards[0]], () => 0.99).id).toBe('none');
  });

  it('draws about one card in five from outside the filters', () => {
    const random = seeded(7);
    const cards = [card('in'), card('out', { off: 0.1 })];
    const draws = Array.from({ length: 2000 }, () => pickNextCard(cards, random).id);
    const share = draws.filter((id) => id === 'out').length / draws.length;
    expect(share).toBeGreaterThan(EXPLORE_SHARE - 0.03);
    expect(share).toBeLessThan(EXPLORE_SHARE + 0.03);
  });

  it('prefers the listing closer to the limit, without leaving the other one out', () => {
    const random = seeded(11);
    const cards = [card('near', { off: 0.02 }), card('far', { off: 0.2 })];
    const near = Array.from({ length: 1000 }, () => pickNextCard(cards, random).id).filter((id) => id === 'near');
    expect(near.length).toBeGreaterThan(750);
    expect(near.length).toBeLessThan(1000);
  });

  it('falls back to the other kind when one has run out', () => {
    expect(pickNextCard([card('out', { off: 0.1 })], () => 0.99).id).toBe('out');
    expect(pickNextCard([card('in')], () => 0).id).toBe('in');
  });
});
