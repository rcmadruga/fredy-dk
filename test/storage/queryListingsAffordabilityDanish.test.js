/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { vi, describe, it, expect, beforeEach } from 'vitest';
import { affordabilityBandFor } from '../../lib/services/finance/listingFilter.js';
import { thresholdsFor, verdictForListing } from '../../lib/services/finance/affordability.js';
import { danishBandFor, danishVerdictForListing } from '../../lib/services/finance/dk/listingVerdict.js';
import { addUsers, createTestDb } from '../helpers/testDb.js';

/**
 * The affordability filter on a mix of German and Danish purchases, against a real in-memory SQLite.
 * A Danish verdict depends on the home's own ejerudgift as well as its price, so it cannot be a price
 * window; this suite checks that what the filter returns is exactly what the verdict chip says, for
 * every listing and every band.
 */

vi.mock('../../lib/services/similarity-check/similarityCache.js', () => ({ removeEntry: vi.fn() }));

const USER = 'user-1';

const PROFILE = {
  personA: { label: 'A', enabled: true, age: 35, primaryIncome: 40000, secondaryIncome: 0 },
  livingCosts: 12000,
  financing: {
    equity: 300000,
    dk: { grossIncomeYearly: 780000, minDisposable: 14000 },
    bundesland: 'NW',
    purchasePriceThreshold: 30000,
    scenarios: [{ id: 'mid', annualRate: 3.8, tilgung: 2, fixedYears: 10 }],
  },
};

const DKK_PROVIDERS = ['boligsiden'];

/** A stretch by its debt, a failure by its ejerudgift: every Danish band has a home. */
const DANISH = [
  { id: 'dk-no-cost', price: 2500000, saleTerms: { ownerCostMonthly: 0 } },
  { id: 'dk-mid-cost', price: 2900000, saleTerms: { ownerCostMonthly: 0 } },
  { id: 'dk-high-cost', price: 2500000, saleTerms: { ownerCostMonthly: 9000 } },
  { id: 'dk-unstated', price: 2000000, saleTerms: null },
  { id: 'dk-far', price: 4000000, saleTerms: null },
  { id: 'dk-no-price', price: null, saleTerms: null },
];

/** 3,000,000 is a German "stretch" and, with no ejerudgift, a Danish "affordable". */
const GERMAN = [
  { id: 'de-affordable', price: 200000 },
  { id: 'de-stretch', price: 3000000 },
  { id: 'de-far', price: 9000000 },
];

/**
 * The band the way `normalizeListingFilters` hands it to the storage: the German price windows, and the
 * homes priced in kroner beside them.
 */
const bandOf = (band, profile, dkkProviders = DKK_PROVIDERS) => {
  const windows = affordabilityBandFor(band, profile);
  const dk = danishBandFor(band, profile, dkkProviders);
  return { groups: windows == null ? [] : [windows], ...(dk == null ? {} : { dk }) };
};

describe('queryListings affordability band with homes priced in kroner', () => {
  let listingsStorage;

  beforeEach(async () => {
    const db = await createTestDb();
    await addUsers(USER);
    await db.execute(`INSERT INTO jobs (id, user_id, name, deal_type) VALUES ('job-buy', ?, 'Buying job', 'buy')`, [
      USER,
    ]);

    const insert = (...values) =>
      db.execute(
        `INSERT INTO listings (id, hash, job_id, price, provider, sale_terms, title, currency, created_at, is_active)
         VALUES (?, ?, 'job-buy', ?, ?, ?, ?, ?, 0, 1)`,
        values,
      );
    for (const row of DANISH) {
      await insert(
        row.id,
        row.id,
        row.price,
        'boligsiden',
        row.saleTerms ? JSON.stringify(row.saleTerms) : null,
        row.id,
        'DKK',
      );
    }
    for (const row of GERMAN) {
      await insert(row.id, row.id, row.price, 'immoscout', null, row.id, 'EUR');
    }

    listingsStorage = await import('../../lib/services/storage/listingsStorage.js');
  });

  const idsFor = async (band) =>
    (
      await listingsStorage.queryListings({
        userId: USER,
        pageSize: 100,
        affordabilityBand: bandOf(band, PROFILE),
      })
    ).result
      .map((row) => row.id)
      .sort();

  /** What the chip says about a seeded row, by the same functions the listings route uses. */
  const chipOf = (row, provider) =>
    provider === 'boligsiden'
      ? danishVerdictForListing({ price: row.price, sale_terms: row.saleTerms ?? null }, PROFILE)
      : verdictForListing(row.price, 'buy', thresholdsFor(PROFILE));

  it('returns, per band, exactly the listings whose chip says that band', async () => {
    for (const band of ['affordable', 'stretch', 'unaffordable']) {
      const expected = [
        ...DANISH.filter((row) => chipOf(row, 'boligsiden') === band),
        ...GERMAN.filter((row) => chipOf(row, 'immoscout') === band),
      ]
        .map((row) => row.id)
        .sort();
      expect(await idsFor(band), band).toEqual(expected);
    }
  });

  it('puts one Danish price in different bands according to its ejerudgift', async () => {
    expect(await idsFor('affordable')).toContain('dk-no-cost');
    expect(await idsFor('stretch')).toContain('dk-mid-cost');
    expect(await idsFor('unaffordable')).toContain('dk-high-cost');
  });

  it('does not judge a Danish price by the German thresholds', async () => {
    // 3,000,000 is a German "stretch"; the Danish home at 2.5 M without costs is not, and a German
    // listing at 3 M still is.
    expect(await idsFor('stretch')).toContain('de-stretch');
    expect(await idsFor('affordable')).not.toContain('de-stretch');
    // 2.5 M with no ejerudgift sits under the German affordable ceiling too, so the exclusion is what
    // keeps the German window from also returning the two dearer-to-run homes of the same price.
    expect(await idsFor('affordable')).not.toContain('dk-high-cost');
    expect(await idsFor('affordable')).not.toContain('dk-mid-cost');
  });

  it('never returns a Danish listing without a price', async () => {
    for (const band of ['affordable', 'stretch', 'unaffordable']) {
      expect(await idsFor(band)).not.toContain('dk-no-price');
    }
  });

  it('leaves the German listings exactly where the price windows put them without Danish providers', async () => {
    const germanOnly = async (band) =>
      (
        await listingsStorage.queryListings({
          userId: USER,
          pageSize: 100,
          affordabilityBand: bandOf(band, PROFILE, []),
        })
      ).result
        .map((row) => row.id)
        .filter((id) => id.startsWith('de-'))
        .sort();
    for (const band of ['affordable', 'stretch', 'unaffordable']) {
      expect(
        (await idsFor(band)).filter((id) => id.startsWith('de-')),
        band,
      ).toEqual(await germanOnly(band));
    }
  });

  it('judges Danish homes when the profile has only the Danish half', async () => {
    const danishOnly = {
      ...PROFILE,
      financing: { equity: 300000, market: 'dk', dk: { grossIncomeYearly: 780000, minDisposable: 14000 } },
    };
    const ids = (
      await listingsStorage.queryListings({
        userId: USER,
        pageSize: 100,
        affordabilityBand: bandOf('affordable', danishOnly),
      })
    ).result
      .map((row) => row.id)
      .sort();
    expect(ids).toEqual(['dk-no-cost', 'dk-unstated']);
  });
});
