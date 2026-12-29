/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/*
 * The three things a Danish bank looks at before it lends on a home, in place of a share-of-income
 * rule: gældsfaktor (debt against yearly income before tax), rådighedsbeløb (what is left a month
 * after housing and fixed costs) and the cash the purchase takes. None is a single figure in law and
 * every bank decides for itself, so each limit is an editable default.
 */

import { num } from '../constants.js';
import { calculateDanishFinancing } from './financing.js';
import {
  DEFAULT_DISPOSABLE_CHILD,
  DEFAULT_DISPOSABLE_COUPLE,
  DEFAULT_DISPOSABLE_SINGLE,
  DEFAULT_MAX_DEBT_FACTOR,
  DEFAULT_STRETCH_DEBT_FACTOR,
} from './constants.js';

const positive = (value, fallback) => (num(value, 0) > 0 ? num(value) : fallback);

/**
 * The limits in effect for a household, the user's own where typed.
 *
 * @param {Object|null|undefined} own The profile's `financing.dk`.
 * @param {number} adults
 * @returns {{grossIncomeYearly: number|null, children: number, maxDebtFactor: number,
 *   stretchDebtFactor: number, minDisposable: number}}
 */
export function bankLimits(own, adults) {
  const children = Math.max(0, Math.floor(num(own?.children, 0)));
  const byHousehold =
    (adults > 1 ? DEFAULT_DISPOSABLE_COUPLE : DEFAULT_DISPOSABLE_SINGLE) + children * DEFAULT_DISPOSABLE_CHILD;
  const maxDebtFactor = positive(own?.maxDebtFactor, DEFAULT_MAX_DEBT_FACTOR);
  return {
    grossIncomeYearly: positive(own?.grossIncomeYearly, null),
    children,
    maxDebtFactor,
    stretchDebtFactor: Math.max(maxDebtFactor, positive(own?.stretchDebtFactor, DEFAULT_STRETCH_DEBT_FACTOR)),
    minDisposable: positive(own?.minDisposable, byHousehold),
  };
}

/**
 * Run a purchase through the three tests.
 *
 * @param {Object} dk Output of `calculateDanishFinancing`.
 * @param {{disposable: number}} budget Net income less living costs and existing debt service.
 * @param {ReturnType<typeof bankLimits>} limits
 * @param {number} existingDebt Outstanding debt that counts towards gældsfaktor.
 * @returns {{verdict: ('affordable'|'stretch'|'unaffordable'|null), debtFactor: Object, disposable: Object,
 *   cash: Object}} `verdict` is the worst of the three, null without a yearly income or an answer on cash.
 */
export function judgeByBankRules(dk, budget, limits, existingDebt = 0) {
  const { grossIncomeYearly, maxDebtFactor, stretchDebtFactor, minDisposable } = limits;
  const factor =
    grossIncomeYearly == null ? null : (dk.funding.totalNominal + Math.max(0, num(existingDebt))) / grossIncomeYearly;
  const debtFactor = {
    value: factor,
    max: maxDebtFactor,
    stretch: stretchDebtFactor,
    result:
      factor == null
        ? null
        : factor <= maxDebtFactor
          ? 'affordable'
          : factor <= stretchDebtFactor
            ? 'stretch'
            : 'unaffordable',
  };
  const left = budget.disposable - dk.totalMonthly.net;
  const disposable = { value: left, min: minDisposable, result: left >= minDisposable ? 'affordable' : 'unaffordable' };
  const shortfall = dk.cashShortfall;
  const cash = {
    needed: dk.cashNeeded,
    shortfall,
    result: shortfall == null ? null : shortfall > 0 ? 'unaffordable' : 'affordable',
  };
  const results = [debtFactor.result, disposable.result, cash.result];
  const verdict = results.includes(null)
    ? null
    : (['unaffordable', 'stretch', 'affordable'].find((band) => results.includes(band)) ?? null);
  return { verdict, debtFactor, disposable, cash };
}

/**
 * The highest price that passes all three tests outright. By bisection: every test only gets harder
 * as the price rises.
 *
 * @param {Object} params Inputs of `calculateDanishFinancing`; `purchasePrice` is ignored.
 * @param {{disposable: number}} budget
 * @param {ReturnType<typeof bankLimits>} limits
 * @param {number} [existingDebt]
 * @returns {number} Kr, 0 when no price passes or the income is not known.
 */
export function maxBankPrice(params, budget, limits, existingDebt = 0) {
  const passes = (purchasePrice) =>
    judgeByBankRules(calculateDanishFinancing({ ...params, purchasePrice }), budget, limits, existingDebt).verdict ===
    'affordable';
  if (!passes(1)) {
    return 0;
  }
  let low = 1;
  let high = 1000000;
  while (passes(high) && high < 1e10) {
    low = high;
    high *= 2;
  }
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2;
    if (passes(mid)) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return Math.floor(low);
}
