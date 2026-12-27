/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildSaleTerms } from '../../lib/services/sale/saleTerms.js';

/**
 * What a for-sale advert states beside the price (owner's costs, earlier sales, time on the market)
 * is stored as JSON with the listing, comes back parsed, and is filled in on a row stored before a
 * provider read it - without ever overwriting what the row already holds.
 */
describe('storeListings, the terms of a sale', () => {
  let db;
  let listingsStorage;

  beforeEach(async () => {
    vi.resetModules();
    const { addUsers, createTestDb } = await import('../helpers/testDb.js');
    db = await createTestDb();
    await addUsers('owner');
    await db.execute(`INSERT INTO jobs (id, user_id, name, deal_type) VALUES ('job-1', 'owner', 'Odense', 'buy')`);

    vi.doMock('../../lib/services/similarity-check/similarityCache.js', () => ({ removeEntry: vi.fn() }));
    listingsStorage = await import('../../lib/services/storage/listingsStorage.js');
  });

  const listing = (hash, overrides = {}) => ({
    id: hash,
    price: 6495000,
    currency: 'DKK',
    size: 229,
    rooms: 9,
    title: `House ${hash}`,
    image: null,
    description: 'nice',
    address: 'Åløkkevænget 2C, 5000 Odense C',
    link: `https://example.com/${hash}`,
    ...overrides,
  });

  const raw = (hash) => db.get('SELECT sale_terms FROM listings WHERE hash = ?', [hash]);
  const { sale } = buildSaleTerms({
    ownerCostMonthly: 3900,
    sales: [{ date: '2013-04-24', amount: 1450000, type: 'normal', area: 229 }],
    daysOnMarket: { current: 20, total: 406 },
  });

  it('stores the terms as JSON', async () => {
    await listingsStorage.storeListings('job-1', 'boligsiden', [listing('a', { sale })]);

    expect(JSON.parse((await raw('a')).sale_terms)).toEqual(sale);
  });

  it('stores NULL, not an empty object, when the advert states nothing', async () => {
    await listingsStorage.storeListings('job-1', 'boligsiden', [listing('none'), listing('empty', { sale: {} })]);

    expect((await raw('none')).sale_terms).toBeNull();
    expect((await raw('empty')).sale_terms).toBeNull();
  });

  it('hands the terms back parsed when the listing is read, and null when it has none', async () => {
    await listingsStorage.storeListings('job-1', 'boligsiden', [listing('a', { sale }), listing('b')]);
    const idOf = async (hash) => (await db.get('SELECT id FROM listings WHERE hash = ?', [hash])).id;

    expect((await listingsStorage.getListingById(await idOf('a'), null, true)).sale_terms).toEqual(sale);
    expect((await listingsStorage.getListingById(await idOf('b'), null, true)).sale_terms).toBeNull();
  });

  it('hands back null for a stored value that is not valid JSON', async () => {
    await listingsStorage.storeListings('job-1', 'boligsiden', [listing('a', { sale })]);
    await db.execute("UPDATE listings SET sale_terms = '{broken' WHERE hash = 'a'");
    const id = (await db.get("SELECT id FROM listings WHERE hash = 'a'")).id;

    expect((await listingsStorage.getListingById(id, null, true)).sale_terms).toBeNull();
  });

  it('fills in the terms on a row stored before they were read', async () => {
    await listingsStorage.storeListings('job-1', 'boligsiden', [listing('a')]);
    expect((await raw('a')).sale_terms).toBeNull();

    await listingsStorage.storeListings('job-1', 'boligsiden', [listing('a', { sale })]);

    expect(JSON.parse((await raw('a')).sale_terms)).toEqual(sale);
  });

  it('does not overwrite what the row already has, so a later edit cannot rewrite what the user saw', async () => {
    await listingsStorage.storeListings('job-1', 'boligsiden', [listing('a', { sale })]);

    await listingsStorage.storeListings('job-1', 'boligsiden', [
      listing('a', { sale: buildSaleTerms({ ownerCostMonthly: 99999 }).sale }),
    ]);

    expect(JSON.parse((await raw('a')).sale_terms)).toEqual(sale);
  });
});
