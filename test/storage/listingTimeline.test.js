/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { vi, describe, it, expect, beforeEach } from 'vitest';
import { forEachDialect } from '../helpers/testDb.js';

forEachDialect((dialect) => {
  describe(`listing timeline on ${dialect}`, () => {
    let db;
    let storage;
    let getListingTimeline;

    beforeEach(async () => {
      vi.resetModules();
      const { addJobs, createTestDb } = await import('../helpers/testDb.js');
      db = await createTestDb({ dialect });
      await addJobs('job-1');
      vi.doMock('../../lib/services/similarity-check/similarityCache.js', () => ({
        addEntry: vi.fn(),
        removeEntry: vi.fn(),
        readmitDuplicates: vi.fn(() => []),
      }));
      storage = await import('../../lib/services/storage/listingsStorage.js');
      ({ getListingTimeline } = await import('../../lib/services/listings/listingTimeline.js'));
      await db.execute(
        `INSERT INTO listings (id, job_id, provider, title, price, currency, created_at, is_active, manually_deleted)
         VALUES ('a', 'job-1', 'boligportal', 'flat', 1000, 'DKK', 100, 1, 0)`,
      );
    });

    it('tells found, price changes, offline and back again, newest first', async () => {
      await storage.recordPriceObservation('a', 1000, 150);
      await storage.recordPriceObservation('a', 900, 200);
      await storage.deactivateListings(['a'], 300);
      await storage.deactivateListings(['a'], 350);
      await storage.reactivateListings(['a'], { manual: false, now: 400 });
      await storage.reactivateListings(['a'], { manual: false, now: 450 });

      expect(await getListingTimeline({ id: 'a', created_at: 100 })).toEqual([
        { type: 'online', at: 400 },
        { type: 'offline', at: 300 },
        { type: 'price', at: 200, oldPrice: 1000, newPrice: 900 },
        { type: 'found', at: 100 },
      ]);
    });
  });
});
