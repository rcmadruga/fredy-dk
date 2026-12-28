/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/services/logger.js', () => ({
  default: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));
vi.mock('../../lib/services/regionalData/regionalDataService.js', () => ({
  getSchoolLayer: vi.fn(async () => ({ available: false, schools: [] })),
  getGroceryLayer: vi.fn(async () => ({ stores: [] })),
  getJobsLayer: vi.fn(async () => ({ failed: true, fetchedAt: null, choropleth: { features: [] } })),
}));

import db from '../../lib/services/storage/db.js';
import roulettePlugin from '../../lib/api/routes/rouletteRouter.js';
import { setThumb } from '../../lib/services/fit/feedback.js';
import { addUsers, createTestDb, forEachDialect } from '../helpers/testDb.js';

forEachDialect((dialect) => {
  describe(`the roulette API (${dialect})`, () => {
    let app;
    const next = async (user, query = '') =>
      (await app.inject({ url: `/next${query}`, headers: { 'x-user': user } })).json();
    const addJob = (id, owner, sharedWith = []) =>
      db.execute(
        `INSERT INTO jobs (id, user_id, name, enabled, deal_type, shared_with_user, provider)
         VALUES (?, ?, ?, 1, 'buy', ?, '[]')`,
        [id, owner, id, JSON.stringify(sharedWith)],
      );
    const addListing = (id, created, job = 'home') =>
      db.execute(
        `INSERT INTO listings (id, hash, provider, job_id, title, price, size, created_at, is_active, manually_deleted)
         VALUES (?, ?, 'boligsiden', ?, ?, 5000000, 120, ?, 1, 0)`,
        [id, id, job, id, created],
      );

    beforeEach(async () => {
      await createTestDb({ dialect });
      await addUsers('ana', 'bo');
      await addJob('home', 'ana', ['bo']);
      await addJob('own', 'bo');
      app = Fastify();
      app.addHook('onRequest', async (request) => {
        request.session = { currentUser: request.headers['x-user'] };
      });
      await app.register(roulettePlugin);
    });

    afterEach(() => app.close());

    it('deals the newest listing the person has not judged, each on their own', async () => {
      await addListing('a', 1);
      await addListing('b', 2);
      expect(await next('ana')).toMatchObject({ card: { id: 'b' }, left: 2, jobs: [{ id: 'home' }] });
      expect((await next('ana')).card.fit).toMatchObject({ score: null, liked: 0 });

      await setThumb('b', 'ana', -1, ['price']);
      expect(await next('ana')).toMatchObject({ card: { id: 'a' }, left: 1 });
      expect(await next('bo')).toMatchObject({ card: { id: 'b' }, left: 2 });
    });

    it('leaves out what was put aside, and stays within the own and shared searches', async () => {
      await addListing('a', 1);
      await addListing('secret', 2, 'own');
      expect((await next('ana')).card.id).toBe('a');
      expect((await next('ana', '?skip=a')).card).toBeNull();
      expect((await next('ana', '?jobId=own')).card).toBeNull();
      expect((await next('bo')).card.id).toBe('secret');
    });
  });
});
