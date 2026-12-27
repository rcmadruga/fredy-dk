/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, expect, it } from 'vitest';
import {
  areaBreach,
  distanceToPolygonsKm,
  normalizeExploreMargin,
  parseBreaches,
  specBreaches,
  withinMargin,
} from '../../lib/utils/exploreMargin.js';

describe('normalizeExploreMargin', () => {
  it('bounds each part and drops what keeps nothing', () => {
    expect(normalizeExploreMargin({ price: 0.9, size: '0.1', areaKm: 80 })).toEqual({
      price: 0.25,
      size: 0.1,
      areaKm: 5,
    });
    expect(normalizeExploreMargin({ price: 0, size: -1, rooms: 1 })).toBeNull();
    for (const nothing of [null, undefined, 'x', []]) expect(normalizeExploreMargin(nothing)).toBeNull();
  });
});

describe('specBreaches', () => {
  const limits = { maxPrice: 1000, minSize: 50 };

  it('names each limit that is missed and by how much', () => {
    expect(specBreaches({ price: 1100, size: 45 }, limits)).toEqual([
      { limit: 'maxPrice', bound: 1000, value: 1100, by: 0.1 },
      { limit: 'minSize', bound: 50, value: 45, by: 0.1 },
    ]);
  });

  it('does not hold an unknown figure against a listing', () => {
    expect(specBreaches({ price: null }, limits)).toEqual([]);
    expect(specBreaches({ price: 5000 }, null)).toEqual([]);
  });
});

describe('withinMargin', () => {
  it('needs a margin for every limit missed, the rooms having none', () => {
    const breaches = specBreaches({ price: 1100, rooms: 1 }, { maxPrice: 1000, minRooms: 2 });
    expect(withinMargin(breaches.slice(0, 1), { price: 0.1 })).toBe(true);
    expect(withinMargin(breaches, { price: 0.25, size: 0.25 })).toBe(false);
    expect(withinMargin(breaches.slice(0, 1), null)).toBe(false);
  });
});

describe('distanceToPolygonsKm', () => {
  it('measures to the nearest edge', () => {
    const ring = [
      [12, 55],
      [12.1, 55],
      [12.1, 55.1],
      [12, 55.1],
      [12, 55],
    ];
    const polygon = { geometry: { coordinates: [ring] } };
    expect(distanceToPolygonsKm(12.05, 55.11, [polygon])).toBeCloseTo(1.11, 1);
    expect(distanceToPolygonsKm(12.05, 55.11, [])).toBe(Infinity);
  });
});

describe('parseBreaches', () => {
  it('reads what was stored and nothing else', () => {
    expect(parseBreaches(JSON.stringify([areaBreach(1.26)]))).toEqual([
      { limit: 'area', bound: null, value: 1.3, by: 0.063 },
    ]);
    for (const nothing of [null, '', '{', '[]', '[{}]']) expect(parseBreaches(nothing)).toBeNull();
  });
});
