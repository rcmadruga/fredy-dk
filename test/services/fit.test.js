/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, it, expect } from 'vitest';
import { featuresOf, predictFit, trainFit } from '../../lib/services/fit/model.js';
import { labelOf } from '../../lib/services/fit/feedback.js';

const rows = (n, label, features, reasons = []) =>
  Array.from({ length: n }, () => ({ label, weight: 1, features, reasons }));

describe('fit model', () => {
  const big = { 'home.size': 1, 'money.budget': 0 };
  const small = { 'home.size': -1, 'money.budget': 0 };

  it('says nothing until there are 10 ratings with 3 of each kind', () => {
    expect(predictFit(trainFit([...rows(4, 1, big), ...rows(4, 0, small)]), big)).toBeNull();
    expect(predictFit(trainFit([...rows(12, 1, big), ...rows(2, 0, small)]), big)).toBeNull();
  });

  it('ranks what was liked above what was not, and names why', () => {
    const model = trainFit([...rows(8, 1, big), ...rows(8, 0, small)]);
    const liked = predictFit(model, big);
    expect(liked.score).toBeGreaterThan(65);
    expect(predictFit(model, small).score).toBeLessThan(35);
    expect(liked.factors).toEqual([{ key: 'home.size', up: true }]);
  });

  it('stays at 50 for a listing like any other when the classes are unbalanced', () => {
    const same = { 'home.size': 0.5 };
    const model = trainFit([...rows(17, 1, same), ...rows(3, 0, same)]);
    expect(predictFit(model, same).score).toBeGreaterThanOrEqual(48);
    expect(predictFit(model, same).score).toBeLessThanOrEqual(52);
  });

  it('lets a reason point at its own metrics', () => {
    const good = { 'home.size': 1, 'money.budget': 1 };
    const bad = { 'home.size': -1, 'money.budget': -1 };
    const model = trainFit([...rows(8, 1, good, ['price']), ...rows(8, 0, bad, ['price'])]);
    expect(model.weights.get('money.budget')).toBeGreaterThan(model.weights.get('home.size'));
  });

  it('takes only measured metrics as features', () => {
    const score = {
      groups: [
        {
          metrics: [
            { key: 'home.size', score: 100 },
            { key: 'home.parking', score: 50, missing: true },
            { key: 'work.jobs', score: null, off: true },
          ],
        },
      ],
    };
    expect(featuresOf(score, '101')).toEqual({ 'home.size': 1, 'kommune:101': 1 });
  });
});

describe('labelOf', () => {
  const none = { thumb: null, status: null, hidden: false, watched: false, active: true };

  it('reads actions as liked or not', () => {
    expect(labelOf(none)).toBeNull();
    expect(labelOf({ ...none, watched: true }).label).toBe(1);
    expect(labelOf({ ...none, status: 'rejected', hidden: true }).label).toBe(1);
    expect(labelOf({ ...none, hidden: true, watched: true }).label).toBe(0);
    expect(labelOf({ ...none, hidden: true, active: false })).toBeNull();
    expect(labelOf({ ...none, thumb: -1, status: 'applied' })).toEqual({ label: 0, weight: 1 });
  });
});
