/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { addUsers, createTestDb } from '../helpers/testDb.js';

let db;
let query;

/**
 * The two reads the listing score makes of the database, each of which must answer a whole page with
 * a single statement.
 */
describe('reads for the listing score', () => {
  let listingsStorage;
  let jobStorage;

  beforeEach(async () => {
    db = await createTestDb();
    await addUsers('owner');
    query = vi.spyOn(db, 'query');
    listingsStorage = await import('../../lib/services/storage/listingsStorage.js');
    jobStorage = await import('../../lib/services/storage/jobStorage.js');
  });

  afterEach(() => query.mockRestore());

  const addJob = (id, dealType, specFilter = null, commuteFilter = null, scoreConfig = null) =>
    db.execute(
      `INSERT INTO jobs (id, user_id, deal_type, spec_filter, commute_filter, score_config) VALUES (?, 'owner', ?, ?, ?, ?)`,
      [id, dealType, specFilter, commuteFilter, scoreConfig],
    );

  const addListing = async (id, jobId, pricePerSqm, extra = '') => {
    await db.execute(`INSERT INTO listings (id, hash, job_id, price_per_sqm, is_active) VALUES (?, ?, ?, ?, 1)`, [
      id,
      id,
      jobId,
      pricePerSqm,
    ]);
    if (extra) await db.execute(`UPDATE listings SET ${extra} WHERE id = '${id}'`);
  };

  describe('getPricePerSqmByJob', () => {
    beforeEach(async () => {
      for (const id of ['j1', 'j2', 'j3']) await addJob(id, 'rent');
    });

    it('groups the prices by job in one query', async () => {
      await addListing('a', 'j1', 10);
      await addListing('b', 'j1', 20);
      await addListing('c', 'j2', 30);
      await addListing('d', 'j3', 40);

      const byJob = await listingsStorage.getPricePerSqmByJob(['j1', 'j2']);

      expect([...byJob.keys()].sort()).toEqual(['j1', 'j2']);
      expect(byJob.get('j1').sort()).toEqual([10, 20]);
      expect(byJob.get('j2')).toEqual([30]);
      expect(query).toHaveBeenCalledTimes(1);
    });

    it('leaves out listings that are offline, deleted or have no figure', async () => {
      await addListing('ok', 'j1', 10);
      await addListing('offline', 'j1', 99, 'is_active = 0');
      await addListing('deleted', 'j1', 99, 'manually_deleted = 1');
      await addListing('blank', 'j1', null);

      expect((await listingsStorage.getPricePerSqmByJob(['j1'])).get('j1')).toEqual([10]);
    });

    it('leaves out a job with nothing to report', async () => {
      expect((await listingsStorage.getPricePerSqmByJob(['j1'])).size).toBe(0);
    });

    it('asks nothing for nothing, and ignores junk ids', async () => {
      expect((await listingsStorage.getPricePerSqmByJob([])).size).toBe(0);
      expect((await listingsStorage.getPricePerSqmByJob(null)).size).toBe(0);
      expect((await listingsStorage.getPricePerSqmByJob([null, '', 5])).size).toBe(0);
      expect(query).not.toHaveBeenCalled();
    });

    it('reads the same job once, however often it is named', async () => {
      await addListing('a', 'j1', 10);
      expect((await listingsStorage.getPricePerSqmByJob(['j1', 'j1', 'j1'])).get('j1')).toEqual([10]);
    });
  });

  describe('getJobsForScoring', () => {
    it('reads the narrow shape of every job in one query', async () => {
      await addJob(
        'j1',
        'buy',
        '{"maxPrice":3000000}',
        '{"action":"notify","limits":{"Work":35}}',
        '{"groups":{"money":2}}',
      );
      await addJob('j2', 'rent', null, null, null);

      const byId = await jobStorage.getJobsForScoring(['j1', 'j2', 'unknown']);

      expect(byId.get('j1')).toEqual({
        dealType: 'buy',
        specFilter: { maxPrice: 3000000 },
        commuteFilter: { action: 'notify', limits: { Work: 35 } },
        scoreConfig: { groups: { money: 2 } },
      });
      expect(byId.get('j2')).toEqual({ dealType: 'rent', specFilter: null, commuteFilter: null, scoreConfig: null });
      expect(byId.has('unknown')).toBe(false);
      expect(query).toHaveBeenCalledTimes(1);
    });

    it('survives a column that holds something that is not JSON', async () => {
      await addJob('j1', 'rent', '{nope', '', 'x');
      const job = (await jobStorage.getJobsForScoring(['j1'])).get('j1');
      expect(job.specFilter).toBeNull();
      expect(job.scoreConfig).toBeNull();
    });

    it('asks nothing for nothing', async () => {
      expect((await jobStorage.getJobsForScoring([])).size).toBe(0);
      expect((await jobStorage.getJobsForScoring(undefined)).size).toBe(0);
      expect(query).not.toHaveBeenCalled();
    });
  });
});
