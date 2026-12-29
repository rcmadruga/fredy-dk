/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import Fastify from 'fastify';

import { addUsers, createTestDb } from '../helpers/testDb.js';

vi.mock('../../lib/services/storage/settingsStorage.js', () => ({
  getSettings: async () => ({ demoMode: false }),
  upsertSettings: () => {},
}));

const ALICE = { id: 'u1', username: 'alice', isAdmin: false };
const RADAR = { watched: true, minScore: 70, minDropPct: 3, backOnMarket: true };

/**
 * The radar config on its way through `jobStorage` and POST /api/jobs, and what the price tracker
 * reads of it.
 */
describe('radar_config through jobStorage and POST /api/jobs', () => {
  let app;
  let storage;

  beforeEach(async () => {
    await createTestDb();
    await addUsers('u1');
    storage = await import('../../lib/services/storage/jobStorage.js');
    const plugin = (await import('../../lib/api/routes/jobRouter.js')).default;
    app = Fastify();
    app.addHook('preHandler', async (request) => {
      request.currentUser = ALICE;
      request.session = { currentUser: ALICE.id };
    });
    await app.register(plugin, { prefix: '/api/jobs' });
  });

  afterEach(async () => {
    await app.close();
  });

  const save = async (id, over = {}) =>
    await storage.upsertJob({
      jobId: id,
      userId: 'u1',
      name: 'Job',
      provider: [],
      notificationAdapter: [],
      dealType: 'buy',
      ...over,
    });

  it('takes the radar from the form and reads it back on all three read paths', async () => {
    const payload = { name: 'Job', provider: [], notificationAdapter: [], dealType: 'buy', radarConfig: RADAR };
    expect((await app.inject({ method: 'POST', url: '/api/jobs', payload })).statusCode).toBe(200);
    const [job] = await storage.getJobs({ includeDisabled: true });
    expect(job.radarConfig).toEqual(RADAR);
    expect((await storage.getJob(job.id)).radarConfig).toEqual(RADAR);
    expect((await storage.queryJobs({ userId: 'u1' })).result[0].radarConfig).toEqual(RADAR);
  });

  it('is off by default, survives an update that does not mention it, and clears with null', async () => {
    await save('j1');
    expect((await storage.getJob('j1')).radarConfig).toBeNull();
    await save('j1', { radarConfig: RADAR });
    await save('j1', { name: 'Renamed' });
    expect(await storage.getJob('j1')).toMatchObject({ name: 'Renamed', radarConfig: RADAR });
    await save('j1', { radarConfig: null });
    expect((await storage.getJob('j1')).radarConfig).toBeNull();
  });

  it("hands the tracker the radar's smallest drop", async () => {
    await save('j1', { radarConfig: RADAR });
    await save('j2', { radarConfig: { ...RADAR, minDropPct: 0 } });
    await save('j3', { radarConfig: { ...RADAR, minDropPct: null } });
    const thresholds = await storage.getPriceChangeThresholdsByJob();
    expect(thresholds.get('j1')).toBe(3);
    expect(thresholds.get('j2')).toBe(0);
    expect(thresholds.has('j3')).toBe(false);
  });
});
