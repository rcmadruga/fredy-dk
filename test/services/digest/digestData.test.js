/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, expect, it } from 'vitest';
import { digestData, priceOver } from '../../../lib/services/digest/digestData.js';

const FROM = 1000;
const TO = 2000;
const period = { from: FROM, to: TO };

const row = (id, over = {}) => ({
  id,
  price: 100,
  previous_price: null,
  price_changed_at: null,
  price_per_sqm: 10,
  currency: 'DKK',
  created_at: 500,
  is_active: 1,
  inactive_since: null,
  isWatched: 0,
  ...over,
});
const history = (entries) =>
  new Map(
    Object.entries(entries).map(([id, readings]) => [
      id,
      readings.map(([observedAt, price]) => ({ observedAt, price })),
    ]),
  );
const run = (rows, readings = {}, minDrop = 1) => digestData(rows, history(readings), period, minDrop);

describe('digestData - price drops', () => {
  it('compares the start of the week with its end, whatever happened between', () => {
    const { drops } = run([row('a', { price: 90 })], {
      a: [
        [600, 100],
        [1200, 120],
        [1800, 90],
      ],
    });
    expect(drops).toMatchObject([{ oldPrice: 100, newPrice: 90 }]);
    expect(drops[0].changePercent).toBeCloseTo(-10);
  });

  it('knows the first change of a listing whose starting price was never recorded', () => {
    const changed = row('a', { price: 80, previous_price: 100, price_changed_at: 1500 });
    expect(run([changed], { a: [[1500, 80]] }).drops).toMatchObject([{ oldPrice: 100, newPrice: 80 }]);
  });

  it('starts a listing found this week at the price it was found with', () => {
    const fresh = row('a', { created_at: 1100, price: 80 });
    const readings = [
      [1100, 100],
      [1500, 80],
    ];
    expect(run([fresh], { a: readings }).drops).toMatchObject([{ oldPrice: 100, newPrice: 80 }]);
  });

  it('leaves out rises, small drops, old drops and homes that are gone', () => {
    const { drops } = run(
      [
        row('rise', { price: 110 }),
        row('small', { price: 99 }),
        row('old', { price: 50 }),
        row('gone', { price: 50, is_active: 0, inactive_since: 1900 }),
        row('steady'),
      ],
      {
        rise: [
          [600, 100],
          [1200, 110],
        ],
        small: [
          [600, 100],
          [1200, 99],
        ],
        old: [
          [500, 100],
          [600, 50],
        ],
        gone: [
          [600, 100],
          [1200, 50],
        ],
      },
      2,
    );
    expect(drops).toEqual([]);
  });

  it('puts the biggest drop first', () => {
    const readings = (price) => [
      [600, 100],
      [1200, price],
    ];
    const { drops } = run([row('a', { price: 95 }), row('b', { price: 70 })], { a: readings(95), b: readings(70) });
    expect(drops.map((drop) => drop.row.id)).toEqual(['b', 'a']);
  });
});

describe('digestData - the rest', () => {
  it('lists what went offline this week, the watched first', () => {
    const { gone } = run([
      row('late', { is_active: 0, inactive_since: 1900 }),
      row('watched', { is_active: 0, inactive_since: 1100, isWatched: 1 }),
      row('before', { is_active: 0, inactive_since: 900 }),
      row('online'),
    ]);
    expect(gone.map((entry) => entry.id)).toEqual(['watched', 'late']);
  });

  it('counts what is on the market at the end of the week', () => {
    const { activeCount } = run([
      row('a'),
      row('unprobed', { is_active: null }),
      row('gone', { is_active: 0, inactive_since: 1500 }),
      row('later', { created_at: 2500 }),
    ]);
    expect(activeCount).toBe(2);
  });

  it('averages the price per m² of each moment’s own homes and prices', () => {
    const { averagePerSqm } = run(
      [
        row('dropped', { price: 80, price_per_sqm: 8 }),
        row('gone', { price_per_sqm: 20, is_active: 0, inactive_since: 1500 }),
        row('new', { created_at: 1500, price_per_sqm: 12 }),
      ],
      {
        dropped: [
          [600, 100],
          [1200, 80],
        ],
      },
    );
    // Before: 10 and 20. Now: 8 and 12.
    expect(averagePerSqm).toEqual({ before: 15, now: 10, currency: 'DKK' });
  });

  it('has no average over two currencies, and no comparison in the first week', () => {
    expect(run([row('a'), row('b', { currency: 'EUR' })]).averagePerSqm).toBeNull();
    expect(run([row('a', { created_at: 1500 })]).averagePerSqm).toEqual({ before: null, now: 10, currency: 'DKK' });
  });

  it('gives a listing without readings its one price', () => {
    expect(priceOver(row('a'), [], FROM)).toEqual({ start: 100, end: 100 });
  });
});
