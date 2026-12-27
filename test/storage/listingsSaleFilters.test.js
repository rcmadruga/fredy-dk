/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The sale filters read the stored sale terms, the way the move-in window reads the rental terms, and
 * the map is filtered by the same code as the overview.
 */
describe('listings filtered by what a for-sale advert states', () => {
  let db;
  let storage;

  beforeEach(async () => {
    vi.resetModules();
    const { addUsers, createTestDb } = await import('../helpers/testDb.js');
    db = await createTestDb();
    await addUsers('owner');
    await db.execute(`INSERT INTO jobs (id, user_id, name, deal_type) VALUES ('job-1', 'owner', 'Odense', 'buy')`);

    const add = (id, terms, over = {}) =>
      db.execute(
        `INSERT INTO listings (id, hash, provider, job_id, price, sale_terms, title, created_at, is_active,
                                 manually_deleted, latitude, longitude, currency)
           VALUES (@id, @id, 'boligsiden', 'job-1', 2000000, @terms, @id, 1, @active, 0, @lat, @lng, 'DKK')`,
        { id, terms: terms == null ? null : JSON.stringify(terms), active: 1, lat: 55.4, lng: 10.4, ...over },
      );

    // ownerCostMonthly / energyLabel / daysOnMarket / priceChangePct, one home each.
    await add('cheap-a', {
      ownerCostMonthly: 2500,
      energyLabel: 'A2020',
      daysOnMarket: { current: 10, total: 10 },
      priceChangePct: 0,
    });
    await add('mid-b', {
      ownerCostMonthly: 3900,
      energyLabel: 'B',
      daysOnMarket: { current: 20, total: 406 },
      priceChangePct: -4.09,
    });
    await add('dear-d', {
      ownerCostMonthly: 6200,
      energyLabel: 'D',
      daysOnMarket: { current: 50, total: 100 },
      priceChangePct: 2,
    });
    await add('edge-gap', {
      ownerCostMonthly: 3000,
      energyLabel: 'c',
      daysOnMarket: { current: 40, total: 100 },
      priceChangePct: -1,
    });
    await add('just-short', {
      ownerCostMonthly: 3000,
      energyLabel: 'G',
      daysOnMarket: { current: 41, total: 100 },
      priceChangePct: null,
    });
    await add('silent', { energyLabel: null, daysOnMarket: { current: null, total: null } });
    await add('no-terms', null);
    await add('mid-b-inactive', { ownerCostMonthly: 3900, energyLabel: 'B' }, { active: 0 });
    await add('mid-b-nocoords', { ownerCostMonthly: 3900, energyLabel: 'B' }, { lat: null, lng: null });

    vi.doMock('../../lib/services/similarity-check/similarityCache.js', () => ({ removeEntry: vi.fn() }));
    storage = await import('../../lib/services/storage/listingsStorage.js');
  });

  const overview = async (filters) =>
    (await storage.queryListings({ isAdmin: true, activityFilter: true, ...filters })).result
      .map((row) => row.id)
      .sort();
  const map = async (filters) =>
    (await storage.getListingsForMap({ isAdmin: true, filters })).listings.map((row) => row.id).sort();

  it('keeps the homes whose ejerudgift is at or under the ceiling, and drops the ones that state none', async () => {
    expect(await overview({ saleOwnerCostMax: 3000 })).toEqual(['cheap-a', 'edge-gap', 'just-short']);
    // Ends included.
    expect(await overview({ saleOwnerCostMax: 3900 })).toContain('mid-b');
    expect(await overview({ saleOwnerCostMax: 3899 })).not.toContain('mid-b');
    // A home with no ejerudgift is not "under" anything.
    expect(await overview({ saleOwnerCostMax: 1e9 })).not.toContain('silent');
    expect(await overview({ saleOwnerCostMax: 1e9 })).not.toContain('no-terms');
  });

  it('keeps the homes with an energy label at least as good as the one chosen', async () => {
    // A2020 counts as an A; the label is stored in either case.
    expect(await overview({ saleEnergyMin: 'A' })).toEqual(['cheap-a']);
    // `mid-b-nocoords` is on the overview, which does not need a position, and absent from the map below.
    expect(await overview({ saleEnergyMin: 'B' })).toEqual(['cheap-a', 'mid-b', 'mid-b-nocoords']);
    expect(await overview({ saleEnergyMin: 'C' })).toEqual(['cheap-a', 'edge-gap', 'mid-b', 'mid-b-nocoords']);
    expect(await overview({ saleEnergyMin: 'G' })).toEqual([
      'cheap-a',
      'dear-d',
      'edge-gap',
      'just-short',
      'mid-b',
      'mid-b-nocoords',
    ]);
  });

  it('keeps the relisted homes: at least 60 days longer in total than with the current realtor', async () => {
    // 406 - 20 = 386 and 100 - 40 = 60 qualify; 100 - 41 = 59, 10 - 10 = 0 and 100 - 50 = 50 do not.
    expect(await overview({ saleRelistedOnly: true })).toEqual(['edge-gap', 'mid-b']);
  });

  it('keeps the homes whose price is down since first listed', async () => {
    expect(await overview({ salePriceReducedOnly: true })).toEqual(['edge-gap', 'mid-b']);
  });

  it('combines the filters with each other', async () => {
    expect(await overview({ saleOwnerCostMax: 3500, saleRelistedOnly: true })).toEqual(['edge-gap']);
    expect(await overview({ saleEnergyMin: 'B', salePriceReducedOnly: true })).toEqual(['mid-b']);
  });

  it('is not narrowed by any of them when they are off', async () => {
    const all = await overview({});
    expect(
      await overview({
        saleOwnerCostMax: null,
        saleEnergyMin: null,
        saleRelistedOnly: false,
        salePriceReducedOnly: false,
      }),
    ).toEqual(all);
    expect(all).toContain('no-terms');
  });

  it('treats a bad value as data, never as SQL', async () => {
    await expect(overview({ saleEnergyMin: "A' OR 1=1 --" })).resolves.toBeInstanceOf(Array);
    expect(await overview({ saleEnergyMin: "A' OR 1=1 --" })).toEqual(await overview({}));
    await expect(overview({ saleOwnerCostMax: '1; DROP TABLE listings' })).resolves.toBeInstanceOf(Array);
  });

  it('filters the map with the same code, and also needs a position and active listings', async () => {
    expect(await map({ saleEnergyMin: 'B' })).toEqual(['cheap-a', 'mid-b']);
    expect(await map({ saleRelistedOnly: true })).toEqual(['edge-gap', 'mid-b']);
    expect(await map({ saleOwnerCostMax: 3900 })).toEqual(['cheap-a', 'edge-gap', 'just-short', 'mid-b']);
  });
});
