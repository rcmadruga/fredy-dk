/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, it, expect } from 'vitest';
import {
  danishBandFor,
  danishResultForListing,
  danishVerdictForListing,
  scoreDanishListing,
} from '../../../../lib/services/finance/dk/listingVerdict.js';
import { thresholdsFor, verdictForListing } from '../../../../lib/services/finance/affordability.js';
import { affordabilityBandFor } from '../../../../lib/services/finance/listingFilter.js';

/**
 * 40,000 kr net a month, 12,000 kr of living costs, 300,000 kr in cash. The German gate (Bundesland,
 * rate scenario) is satisfied too, so the same profile can be judged both ways.
 */
const PROFILE = {
  personA: { label: 'A', enabled: true, age: 35, primaryIncome: 40000, secondaryIncome: 0 },
  livingCosts: 12000,
  financing: {
    equity: 300000,
    market: 'dk',
    dk: { grossIncomeYearly: 780000, minDisposable: 14000 },
    bundesland: 'NW',
    scenarios: [{ id: 'mid', annualRate: 3.8, tilgung: 2, fixedYears: 10 }],
  },
};

const home = (price, ownerCostMonthly = null) => ({
  id: `home-${price}-${ownerCostMonthly}`,
  price,
  sale_terms: ownerCostMonthly == null ? null : { ownerCostMonthly },
});

describe('danishVerdictForListing', () => {
  it('judges a home priced in kroner with the Danish model', () => {
    expect(danishVerdictForListing(home(2000000), PROFILE)).toBe('affordable');
    expect(danishVerdictForListing(home(4000000), PROFILE)).toBe('unaffordable');
  });

  it('is not the German verdict for the same number', () => {
    // 3,000,000 sits between the German ceilings of this household, which know nothing of kroner or of
    // the Danish loans. Judged the Danish way it is affordable with no ejerudgift and out of reach with one.
    const thresholds = thresholdsFor(PROFILE);
    expect(verdictForListing(3000000, 'buy', thresholds)).toBe('stretch');
    expect(danishVerdictForListing(home(2800000), PROFILE)).toBe('affordable');
    expect(danishVerdictForListing(home(2800000, 4000), PROFILE)).toBe('unaffordable');
  });

  it("uses the advert's own ejerudgift, and the debt for the stretch band", () => {
    expect(danishVerdictForListing(home(2500000, 0), PROFILE)).toBe('affordable');
    expect(danishVerdictForListing(home(2900000, 0), PROFILE)).toBe('stretch');
    expect(danishVerdictForListing(home(2500000, 9000), PROFILE)).toBe('unaffordable');
  });

  it('takes the valuation of the advert into the one-off costs', () => {
    const plain = danishResultForListing(home(2000000), PROFILE);
    const valued = danishResultForListing({ price: 2000000, sale_terms: { publicValuation: 3000000 } }, PROFILE);
    expect(valued.dk.oneOff.skoede.basis).toBe(3000000);
    expect(valued.dk.oneOff.total).toBeGreaterThan(plain.dk.oneOff.total);
  });

  it('judges nothing without a price or with a profile too thin for the model', () => {
    expect(danishVerdictForListing(home(null), PROFILE)).toBeNull();
    expect(danishVerdictForListing(home(0), PROFILE)).toBeNull();
    expect(danishVerdictForListing(home(2000000), null)).toBeNull();
    expect(danishVerdictForListing(home(2000000), { ...PROFILE, livingCosts: null })).toBeNull();
  });
});

describe('scoreDanishListing', () => {
  it('returns the sweep shape in kroner, with the same verdict as the chip', () => {
    const listing = { ...home(2900000, 0), title: 'Villa', address: 'Vej 1' };
    const scored = scoreDanishListing(listing, PROFILE);
    expect(scored).toMatchObject({
      id: listing.id,
      title: 'Villa',
      address: 'Vej 1',
      currency: 'DKK',
      price: 2900000,
      verdict: 'stretch',
    });
    expect(scored.verdict).toBe(danishVerdictForListing(listing, PROFILE));
    expect(scored.monthlyPayment).toBeGreaterThan(0);
    expect(scored.closingCosts).toBeGreaterThan(0);
    expect(scored.loanAmount).toBeGreaterThan(0);
  });

  it('returns null for a listing without a price', () => {
    expect(scoreDanishListing(home(null), PROFILE)).toBeNull();
  });
});

describe('danishBandFor', () => {
  it('is nothing without a provider priced in kroner, or for a band that does not exist', () => {
    expect(danishBandFor('affordable', PROFILE, [])).toBeNull();
    expect(danishBandFor('cheap', PROFILE, ['boligsiden'])).toBeNull();
  });

  it('names the band and the providers it judges', () => {
    expect(danishBandFor('stretch', PROFILE, ['boligsiden'])).toMatchObject({
      band: 'stretch',
      providers: ['boligsiden'],
    });
  });

  it('still filters when only the Danish half of the profile is there', () => {
    const danishOnly = {
      ...PROFILE,
      financing: { equity: 300000, market: 'dk', dk: { grossIncomeYearly: 780000, minDisposable: 14000 } },
    };
    expect(affordabilityBandFor('affordable', danishOnly)).toBeNull();
    expect(danishBandFor('affordable', danishOnly, ['boligsiden']).providers).toEqual(['boligsiden']);
  });

  it('is nothing when the profile is too thin for the Danish model', () => {
    expect(danishBandFor('affordable', { ...PROFILE, livingCosts: null }, ['boligsiden'])).toBeNull();
  });
});
