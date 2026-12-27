/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The move-in window filters on the date in the stored rental terms, and the map is filtered by the
 * same code as the overview - which is what these assert, since the two used to disagree.
 */
describe('listings filtered by when the home is free', () => {
  let db;
  let storage;

  beforeEach(async () => {
    vi.resetModules();
    const { addUsers, createTestDb } = await import('../helpers/testDb.js');
    db = await createTestDb();
    await addUsers('owner', 'user-1');
    await db.execute(`INSERT INTO jobs (id, user_id, name, deal_type) VALUES ('job-1', 'owner', 'Zealand', 'rent')`);

    const add = (id, terms, over = {}) =>
      db.execute(
        `INSERT INTO listings (id, hash, provider, job_id, price, rental_terms, title, created_at, is_active,
                                 manually_deleted, latitude, longitude, currency)
           VALUES (@id, @id, @provider, 'job-1', 5000, @terms, @id, @created, @active, 0, @lat, @lng, 'DKK')`,
        {
          id,
          terms: terms == null ? null : JSON.stringify(terms),
          provider: 'boligportal',
          created: 1,
          active: 1,
          lat: 55.9,
          lng: 12.3,
          ...over,
        },
      );
    await add('dec26', { availableFrom: '2026-12-01' });
    await add('jan27', { availableFrom: '2027-01-15' });
    await add('mar27', { availableFrom: '2027-03-31' });
    await add('apr27', { availableFrom: '2027-04-01' });
    await add('undated-rental', { deposit: 15000 });
    await add('no-terms', null);
    await add('asap', { availableImmediately: true });
    await add('jan27-inactive', { availableFrom: '2027-01-20' }, { active: 0 });
    await add('jan27-nocoords', { availableFrom: '2027-01-25' }, { lat: null, lng: null });
    await add('jan27-other-provider', { availableFrom: '2027-02-01' }, { provider: 'lejebolig' });

    vi.doMock('../../lib/services/similarity-check/similarityCache.js', () => ({ removeEntry: vi.fn() }));
    storage = await import('../../lib/services/storage/listingsStorage.js');
  });

  const overview = async (filters) =>
    (await storage.queryListings({ isAdmin: true, activityFilter: true, ...filters })).result
      .map((row) => row.id)
      .sort();
  const map = async (filters, extra = {}) =>
    (await storage.getListingsForMap({ isAdmin: true, filters, ...extra })).listings.map((row) => row.id).sort();

  describe('the overview', () => {
    it('keeps the homes free inside the window, ends included, and the ones that state no date', async () => {
      expect(await overview({ moveInFrom: '2027-01-01', moveInTo: '2027-03-31' })).toEqual([
        'jan27',
        'jan27-nocoords',
        'jan27-other-provider',
        'mar27',
        'no-terms',
        'undated-rental',
      ]);
    });

    it('can leave out the listings that state no date', async () => {
      expect(await overview({ moveInFrom: '2027-01-01', moveInTo: '2027-03-31', moveInDatedOnly: true })).toEqual([
        'jan27',
        'jan27-nocoords',
        'jan27-other-provider',
        'mar27',
      ]);
    });

    it('takes an open start and an open end', async () => {
      expect(await overview({ moveInFrom: '2027-03-31', moveInDatedOnly: true })).toEqual(['apr27', 'mar27']);
      // Not the "as soon as possible" listing, which is free from today and so depends on the day this runs.
      expect((await overview({ moveInTo: '2026-12-31', moveInDatedOnly: true })).filter((id) => id !== 'asap')).toEqual(
        ['dec26'],
      );
    });

    it('treats "as soon as possible" as free from today: outside a window that starts later, inside one that includes today', async () => {
      expect(await overview({ moveInFrom: '2027-01-01', moveInTo: '2027-03-31', moveInDatedOnly: true })).not.toContain(
        'asap',
      );
      expect(await overview({ moveInFrom: '2000-01-01', moveInTo: '2999-12-31', moveInDatedOnly: true })).toContain(
        'asap',
      );
      expect(await overview({ moveInTo: '2000-01-01', moveInDatedOnly: true })).not.toContain('asap');
    });

    it('counts "as soon as possible" as stating a date, so dated-only keeps it', async () => {
      expect(await overview({ moveInFrom: '2000-01-01', moveInDatedOnly: true })).toContain('asap');
      expect(await overview({ moveInFrom: '2000-01-01', moveInDatedOnly: true })).not.toContain('undated-rental');
    });

    it('is not narrowed at all by the dated-only flag without a window', async () => {
      expect(await overview({ moveInDatedOnly: true })).toHaveLength((await overview({})).length);
    });

    it('treats the dates as data, never as SQL', async () => {
      await expect(overview({ moveInFrom: "2027-01-01' OR 1=1 --" })).resolves.toBeInstanceOf(Array);
    });
  });

  describe('the map, filtered by the same code', () => {
    it('applies the same window, and also needs a position and shows active listings by default', async () => {
      // Not in the overview's answer above: jan27-inactive (inactive) and jan27-nocoords (no position).
      expect(await map({ moveInFrom: '2027-01-01', moveInTo: '2027-03-31', moveInDatedOnly: true })).toEqual([
        'jan27',
        'jan27-other-provider',
        'mar27',
      ]);
    });

    it('answers every other overview filter the same way too, not only this one', async () => {
      expect(await overview({ providerFilter: 'lejebolig' })).toEqual(['jan27-other-provider']);
      expect(await map({ providerFilter: 'lejebolig' })).toEqual(['jan27-other-provider']);
      expect(await map({ moveInFrom: '2027-01-01', moveInTo: '2027-03-31', providerFilter: 'lejebolig' })).toEqual([
        'jan27-other-provider',
      ]);
    });

    it('filters by watched, which the map could not before', async () => {
      await db.execute("INSERT INTO watch_list (id, listing_id, user_id) VALUES ('w1', 'mar27', 'user-1')");

      expect(await map({ watchListFilter: true }, { userId: 'user-1' })).toEqual(['mar27']);
      expect(await map({ watchListFilter: false }, { userId: 'user-1' })).not.toContain('mar27');
    });

    it('shows active listings when the caller names no activity filter, and every listing when it says null', async () => {
      expect(await map({})).not.toContain('jan27-inactive');
      expect(await map({ activityFilter: null })).toContain('jan27-inactive');
      expect(await map({ activityFilter: false })).toEqual(['jan27-inactive']);
    });

    it('still takes a job on its own', async () => {
      expect((await map({}, { jobId: 'job-1' })).length).toBeGreaterThan(0);
      expect(await map({}, { jobId: 'nobody' })).toEqual([]);
    });

    it('leaves out a listing without a position however it is filtered', async () => {
      expect(await map({ activityFilter: null })).not.toContain('jan27-nocoords');
      expect(await overview({})).toContain('jan27-nocoords');
    });
  });
});
