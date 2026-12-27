/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * What a rental advert states beside the rent (deposit, prepaid rent, lease, when the home is free)
 * is stored as JSON with the listing, comes back parsed, and is filled in on a row stored before a
 * provider read it - without ever overwriting what the row already holds.
 */
describe('storeListings, the terms of a rental', () => {
  let db;
  let listingsStorage;

  beforeEach(async () => {
    vi.resetModules();
    const { addUsers, createTestDb } = await import('../helpers/testDb.js');
    db = await createTestDb();
    await addUsers('owner');
    await db.execute(`INSERT INTO jobs (id, user_id, name, deal_type) VALUES ('job-1', 'owner', 'Hillerød', 'rent')`);

    vi.doMock('../../lib/services/similarity-check/similarityCache.js', () => ({ removeEntry: vi.fn() }));
    listingsStorage = await import('../../lib/services/storage/listingsStorage.js');
  });

  const listing = (hash, overrides = {}) => ({
    id: hash,
    price: 5900,
    currency: 'DKK',
    size: 37,
    rooms: 2,
    title: `Flat ${hash}`,
    image: null,
    description: 'nice',
    address: '3400 Hillerød',
    link: `https://example.com/${hash}`,
    ...overrides,
  });

  const raw = (hash) => db.get('SELECT charges_included, charges, rental_terms FROM listings WHERE hash = ?', [hash]);
  const terms = { deposit: 17700, prepaidRent: 5900, leasePeriodMonths: 0, availableFrom: '2027-01-15' };

  it('stores the terms as JSON', async () => {
    await listingsStorage.storeListings('job-1', 'boligportal', [listing('a', { rental: terms })]);

    expect(JSON.parse((await raw('a')).rental_terms)).toEqual(terms);
  });

  it('stores NULL, not an empty object, when the advert states nothing', async () => {
    await listingsStorage.storeListings('job-1', 'boligportal', [listing('none'), listing('empty', { rental: {} })]);

    expect((await raw('none')).rental_terms).toBeNull();
    expect((await raw('empty')).rental_terms).toBeNull();
  });

  it('hands the terms back parsed when the listing is read, and null when it has none', async () => {
    await listingsStorage.storeListings('job-1', 'boligportal', [listing('a', { rental: terms }), listing('b')]);
    const idOf = async (hash) => (await db.get('SELECT id FROM listings WHERE hash = ?', [hash])).id;

    expect((await listingsStorage.getListingById(await idOf('a'), null, true)).rental_terms).toEqual(terms);
    expect((await listingsStorage.getListingById(await idOf('b'), null, true)).rental_terms).toBeNull();
  });

  it('fills in the terms, the basis and the charges on a row stored before they were read', async () => {
    await listingsStorage.storeListings('job-1', 'boligportal', [listing('a')]);
    expect(await raw('a')).toEqual({ charges_included: null, charges: null, rental_terms: null });

    await listingsStorage.storeListings('job-1', 'boligportal', [
      listing('a', { rental: terms, chargesIncluded: false, charges: 450 }),
    ]);

    expect((await raw('a')).charges_included).toBe(0);
    expect((await raw('a')).charges).toBe(450);
    expect(JSON.parse((await raw('a')).rental_terms)).toEqual(terms);
  });

  it('does not overwrite what the row already has, so a later edit cannot rewrite what the user saw', async () => {
    await listingsStorage.storeListings('job-1', 'boligportal', [
      listing('a', { rental: terms, chargesIncluded: false, charges: 450 }),
    ]);

    await listingsStorage.storeListings('job-1', 'boligportal', [
      listing('a', { rental: { deposit: 99999 }, chargesIncluded: true, charges: 9 }),
    ]);

    expect((await raw('a')).charges_included).toBe(0);
    expect((await raw('a')).charges).toBe(450);
    expect(JSON.parse((await raw('a')).rental_terms)).toEqual(terms);
  });
});
