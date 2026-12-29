/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, it, expect } from 'vitest';
import {
  computeDanishResult,
  danishParamsFor,
  isDanishMarket,
  isDanishProfileComplete,
  validateDanishParams,
} from '../../../../lib/services/finance/dk/result.js';
import { normalizeProfile } from '../../../../lib/services/finance/profile.js';

/**
 * 40,000 kr net a month and 12,000 kr of living costs: the 35 % rule allows 14,000 kr of housing a
 * month, and 28,000 kr is left after living costs.
 */
const household = (financing = {}) => ({
  personA: { label: 'A', enabled: true, age: 35, primaryIncome: 40000, secondaryIncome: 0 },
  livingCosts: 12000,
  financing: {
    purchasePrice: 2000000,
    equity: 300000,
    market: 'dk',
    ...financing,
    dk: { grossIncomeYearly: 780000, ...financing.dk },
  },
});

describe('computeDanishResult', () => {
  it('says which model and currency it answers in', () => {
    const result = computeDanishResult(household());
    expect(result.model).toBe('dk');
    expect(result.currency).toBe('DKK');
    expect(result.dk.purchasePrice).toBe(2000000);
  });

  it('takes the price and cash from the profile and the home facts from the advert', () => {
    const result = computeDanishResult(household(), {
      saleTerms: { ownerCostMonthly: 3900, publicValuation: 2700000, landTaxPerMille: 5.7 },
    });
    expect(result.dk.running).toMatchObject({ ownerCostMonthly: 3900, source: 'advert' });
    expect(result.dk.params.publicValuation).toBe(2700000);
    expect(result.dk.params.landTaxPerMille).toBe(5.7);
    // Cash on hand is the profile's equity; skoede on 2,700,000 (the valuation beats the price):
    // 1,850 + 0.6 % of 2,700,000 = 1,850 + 16,200 = 18,050.
    expect(result.dk.params.cashAvailable).toBe(300000);
    expect(result.dk.oneOff.skoede.total).toBe(18050);
  });

  it('lets the advert win over the figures typed into the calculator page', () => {
    const profile = household({ dk: { ownerCostMonthly: 1000, publicValuation: 1000000 } });
    const result = computeDanishResult(profile, { saleTerms: { ownerCostMonthly: 3900 } });
    expect(result.dk.running.ownerCostMonthly).toBe(3900);
    // The advert states no valuation, so the typed one stands.
    expect(result.dk.params.publicValuation).toBe(1000000);
  });

  it('applies the user’s own choices from financing.dk', () => {
    const result = computeDanishResult(household({ dk: { downPaymentPct: 10, realkredit: { rate: 3 } } }));
    expect(result.dk.funding.downPayment).toBe(200000);
    expect(result.dk.loans.realkredit.annualRate).toBe(3);
  });

  it('shares the deduction threshold between two people', () => {
    const couple = household();
    couple.personB = { label: 'B', enabled: true, age: 33, primaryIncome: 20000, secondaryIncome: 0 };
    expect(danishParamsFor(normalizeProfile(couple)).persons).toBe(2);
    expect(danishParamsFor(normalizeProfile(household())).persons).toBe(1);
  });

  it('judges a home by the three tests a bank runs', () => {
    // 2,000,000 kr on the defaults: loans 10,738 gross, 8,379 net of rentefradrag. Plus a 3,000 kr
    // ejerudgift = 11,379 of the 14,000 kr ceiling: 28 % of 40,000 net income -> affordable.
    const result = computeDanishResult(household(), { saleTerms: { ownerCostMonthly: 3000 } });
    expect(result.dk.totalMonthly.net).toBeCloseTo(11379, -1);
    expect(result.verdict).toBe('affordable');
    expect(result.rateShareOfNetIncome).toBeCloseTo(11379 / 40000, 2);
    // A dearer home on the same household is a stretch, then out of reach.
    const dear = computeDanishResult(household({ purchasePrice: 3200000 }), { saleTerms: { ownerCostMonthly: 3000 } });
    expect(['stretch', 'unaffordable']).toContain(dear.verdict);
    const absurd = computeDanishResult(household({ purchasePrice: 9000000 }), {
      saleTerms: { ownerCostMonthly: 3000 },
    });
    expect(absurd.verdict).toBe('unaffordable');
  });

  it('reports the highest price inside the budget', () => {
    const result = computeDanishResult(household(), { saleTerms: { ownerCostMonthly: 3000 } });
    const max = result.recommendation.maxAffordablePrice;
    expect(max).toBeGreaterThan(2000000);
    const atMax = computeDanishResult(household({ purchasePrice: max }), { saleTerms: { ownerCostMonthly: 3000 } });
    expect(atMax.verdict).toBe('affordable');
  });

  it('gives each person a debt-free age from the longer loan', () => {
    const result = computeDanishResult(household());
    // 30-year realkredit is the longest: 35 + 30 = 65.
    expect(result.debtFreeAges[0].ageWhenDebtFree).toBe(65);
  });
});

describe('isDanishMarket / isDanishProfileComplete', () => {
  it('reads the market off the buying block', () => {
    expect(isDanishMarket({ financing: { market: 'dk' } })).toBe(true);
    expect(isDanishMarket({ financing: { market: 'de' } })).toBe(false);
    expect(isDanishMarket({ financing: {} })).toBe(false);
    expect(isDanishMarket(null)).toBe(false);
  });

  it('falls back to the country for a household that only saved renting', () => {
    expect(isDanishMarket({ rulesCountry: 'dk' })).toBe(true);
    expect(isDanishMarket({ rulesCountry: 'dk', financing: { market: 'de' } })).toBe(false);
  });

  it('needs an income, living costs and a saved buying block, not equity or a Bundesland', () => {
    expect(isDanishProfileComplete(household())).toBe(true);
    expect(isDanishProfileComplete({ ...household(), livingCosts: null })).toBe(false);
    expect(isDanishProfileComplete({ ...household(), financing: undefined })).toBe(false);
    expect(isDanishProfileComplete({ ...household(), personA: { enabled: true, primaryIncome: 0 } })).toBe(false);
    expect(isDanishProfileComplete(null)).toBe(false);
  });
});

describe('validateDanishParams', () => {
  it('accepts a profile without a Danish block', () => {
    expect(validateDanishParams(undefined)).toBeNull();
    expect(validateDanishParams(null)).toBeNull();
  });

  it('refuses a rate or amount that makes no sense', () => {
    expect(validateDanishParams({ realkredit: { rate: 400 } })).toMatch(/between 0 and 100/);
    expect(validateDanishParams({ lenderFees: -5 })).toMatch(/negative/);
  });
});

describe('the bank tests', () => {
  const cost = { saleTerms: { ownerCostMonthly: 3000 } };

  it('stretches, then fails, as the debt grows against the yearly income', () => {
    const at = (grossIncomeYearly) => computeDanishResult(household({ dk: { grossIncomeYearly } }), cost);
    // 2,000,000 kr at 5 % down is 1.9 million of debt.
    expect(at(600000).bank.debtFactor.result).toBe('affordable');
    expect(at(500000).verdict).toBe('stretch');
    expect(at(400000).verdict).toBe('unaffordable');
  });

  it('asks more left over of a household with children', () => {
    const result = computeDanishResult(household({ dk: { children: 2 } }), cost);
    expect(result.bank.disposable.min).toBe(7010 + 2 * 2460);
    const own = computeDanishResult(household({ dk: { minDisposable: 20000 } }), cost);
    expect(own.verdict).toBe('unaffordable');
  });

  it('fails a home whose udbetaling and fees are more than the cash', () => {
    const result = computeDanishResult(household({ equity: 50000 }), cost);
    expect(result.bank.cash.result).toBe('unaffordable');
    expect(result.verdict).toBe('unaffordable');
  });

  it('gives no verdict without the yearly income or an answer on cash', () => {
    expect(computeDanishResult(household({ dk: { grossIncomeYearly: null } }), cost).verdict).toBeNull();
    expect(computeDanishResult(household({ equity: null }), cost).verdict).toBeNull();
    expect(isDanishProfileComplete(household({ equity: null }))).toBe(false);
  });
});
