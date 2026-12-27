/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/services/logger.js', () => ({
  default: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

import db from '../../lib/services/storage/db.js';
import { getJob, upsertJob } from '../../lib/services/storage/jobStorage.js';
import { getListingsKpisForJobIds, queryListings } from '../../lib/services/storage/listingsStorage.js';
import { reviewOutsideListing, reviewOutsideListings } from '../../lib/services/listings/outsideFilter.js';
import { addJobs, createTestDb, forEachDialect, JOB_OWNER } from '../helpers/testDb.js';

forEachDialect((dialect) => {
  describe(`listings outside the filters (${dialect})`, () => {
    const over = (price) => [{ limit: 'maxPrice', bound: 1000, value: price, by: 0.1 }];
    const add = (id, price, outside = null) =>
      db.execute(
        `INSERT INTO listings (id, hash, provider, job_id, title, price, created_at, is_active, manually_deleted, outside_filter)
         VALUES (?, ?, 'p', 'job', ?, ?, 1, 1, 0, ?)`,
        [id, id, id, price, outside == null ? null : JSON.stringify(outside)],
      );
    const shown = async (extra = {}) =>
      (await queryListings({ userId: JOB_OWNER, pageSize: 50, page: 1, ...extra })).result.map((row) => row.id).sort();

    beforeEach(async () => {
      await createTestDb({ dialect });
      await addJobs('job');
      await db.execute(`UPDATE jobs SET spec_filter = '{"maxPrice":1000}'`);
      await add('in', 900);
      await add('out', 1100, over(1100));
    });

    it('are hidden and not counted, until asked for or starred', async () => {
      expect(await shown()).toEqual(['in']);
      expect(await shown({ includeExploration: true })).toEqual(['in', 'out']);
      expect((await getJob('job')).numberOfFoundListings ?? 1).toBe(1);
      expect((await getListingsKpisForJobIds(['job'])).numberOfActiveListings).toBe(1);
      await db.execute(`INSERT INTO watch_list (id, listing_id, user_id) VALUES ('w', 'out', ?)`, [JOB_OWNER]);
      expect(await shown()).toEqual(['in', 'out']);
    });

    it('become ordinary ones when their price drops into the limit', async () => {
      const row = await db.get(`SELECT * FROM listings WHERE id = 'out'`);
      expect(await reviewOutsideListing({ ...row, price: 1050 })).toBe(true);
      expect(await shown()).toEqual(['in']);
      expect(await reviewOutsideListing({ ...row, price: 990 })).toBe(false);
      expect(await shown()).toEqual(['in', 'out']);
    });

    it('become ordinary ones when the limit moves past them, and never the other way', async () => {
      await reviewOutsideListings({ id: 'job', specFilter: { maxPrice: 1200 } });
      expect(await shown()).toEqual(['in', 'out']);
      await reviewOutsideListings({ id: 'job', specFilter: { maxPrice: 100 } });
      expect(await shown()).toEqual(['in', 'out']);
    });

    it('keep their margin on the job through an update that does not mention it', async () => {
      const save = (extra) => upsertJob({ jobId: 'job', userId: JOB_OWNER, name: 'job', provider: [], ...extra });
      await save({ exploreMargin: { price: 0.15 } });
      expect((await getJob('job')).exploreMargin).toEqual({ price: 0.15 });
      await save({});
      expect((await getJob('job')).exploreMargin).toEqual({ price: 0.15 });
      await save({ exploreMargin: null });
      expect((await getJob('job')).exploreMargin).toBeNull();
    });
  });
});
