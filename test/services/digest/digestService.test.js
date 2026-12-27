/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addUsers, createTestDb, forEachDialect } from '../../helpers/testDb.js';

const sent = vi.hoisted(() => ({ calls: [], fail: false }));
vi.mock('../../../lib/notification/notify.js', () => ({
  sendDigest: (digest, channels, jobId) => {
    sent.calls.push({ digest, channels, jobId });
    return channels.map(() => (sent.fail ? Promise.reject(new Error('down')) : Promise.resolve()));
  },
}));
// The score reads national layers over the network. The rows say what they score.
vi.mock('../../../lib/services/score/context.js', () => ({
  attachScores: async (rows) => rows.map((row) => ({ ...row, score: { total: Number(row.notes) } })),
}));
vi.mock('../../../lib/services/logger.js', () => ({
  default: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
}));

const { sendDigestNow, sendDueDigests } = await import('../../../lib/services/digest/digestService.js');
const { getJob, upsertJob } = await import('../../../lib/services/storage/jobStorage.js');
const { getJobsUsingChannel, getUsageCounts, upsertChannel } =
  await import('../../../lib/services/storage/configuredAdapterStorage.js');
const { upsertSettings } = await import('../../../lib/services/storage/settingsStorage.js');

const NOW = Date.parse('2026-12-27T10:00:00Z');
const SLOT = Date.parse('2026-12-27T08:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const OWNER = { id: 'u1', isAdmin: false };

forEachDialect((dialect) => {
  describe(`weekly digest (${dialect})`, () => {
    let db;
    let channel;

    const digestConfig = (over = {}) => ({
      weekday: 0,
      hour: 9,
      channelIds: [channel],
      instant: true,
      scheduledSince: SLOT - 30 * DAY,
      ...over,
    });
    const saveJob = (over = {}) =>
      upsertJob({
        jobId: 'j1',
        userId: 'u1',
        name: 'Odense',
        provider: [],
        notificationAdapter: [],
        dealType: 'buy',
        digestConfig: digestConfig(),
        ...over,
      });
    const addListing = (id, over = {}) => {
      const row = {
        id,
        hash: id,
        job_id: 'j1',
        provider: 'boligsiden',
        title: id,
        address: 'Nørregade 1, Odense',
        link: `https://example.com/${id}`,
        price: 1000000,
        currency: 'DKK',
        size: 50,
        price_per_sqm: 20000,
        created_at: SLOT - 2 * DAY,
        is_active: 1,
        notes: '50',
        ...over,
      };
      const keys = Object.keys(row);
      return db.execute(
        `INSERT INTO listings (${keys.join(', ')}) VALUES (${keys.map((key) => `@${key}`).join(', ')})`,
        row,
      );
    };
    const lastSent = async () => (await db.get(`SELECT digest_last_sent_at AS at FROM jobs WHERE id = 'j1'`)).at;
    const names = (kind) =>
      (sent.calls[0].digest.sections.find((section) => section.kind === kind)?.items ?? []).map((item) => item.title);

    beforeEach(async () => {
      sent.calls = [];
      sent.fail = false;
      db = await createTestDb({ dialect });
      await addUsers('u1', 'u2');
      await upsertSettings({ workingHours: { from: '', to: '', timeZone: 'Europe/Copenhagen' } });
      channel = await upsertChannel({ userId: 'u1', adapterId: 'smtp', name: 'Mail', fields: { host: 'h' } });
      await saveJob();
    });
    afterEach(() => db.close());

    it('sends a due digest once, to its own channel', async () => {
      expect(await sendDueDigests(NOW)).toBe(1);
      expect(await sendDueDigests(NOW + 60 * 60 * 1000)).toBe(0);
      expect(sent.calls).toHaveLength(1);
      expect(sent.calls[0]).toMatchObject({
        jobId: 'j1',
        channels: [{ id: 'smtp', name: 'Mail', fields: { host: 'h' }, configuredAdapterId: channel }],
      });
      expect(await sendDueDigests(NOW + 7 * DAY)).toBe(1);
    });

    it('waits for the first scheduled time after it was set up, and skips a job that is off', async () => {
      await saveJob({ digestConfig: digestConfig({ scheduledSince: SLOT + 1 }) });
      expect(await sendDueDigests(NOW)).toBe(0);
      await saveJob({ enabled: false });
      expect(await sendDueDigests(NOW)).toBe(0);
    });

    it('tries again when no channel took it', async () => {
      sent.fail = true;
      expect(await sendDueDigests(NOW)).toBe(0);
      expect(await lastSent()).toBeNull();
      sent.fail = false;
      expect(await sendDueDigests(NOW + 60 * 60 * 1000)).toBe(1);
    });

    it('holds the listings of the week, best score first', async () => {
      await addListing('fair', { notes: '40' });
      await addListing('best', { notes: '90' });
      await addListing('last week', { created_at: SLOT - 8 * DAY });
      await addListing('after the slot', { created_at: SLOT + 1 });
      await addListing('removed', { manually_deleted: 1 });
      await addListing('by hand', { added_manually: 1 });
      await sendDueDigests(NOW);
      expect(names('new')).toEqual(['best', 'fair']);
      expect(sent.calls[0].digest.summary[0]).toBe('2 new, 4 on the market');
    });

    it('leaves out what the job does not notify about', async () => {
      await saveJob({
        excludedLocations: ['Vollsmose'],
        marketFilter: { action: 'notify', minBelowMarketPercent: 10 },
      });
      await addListing('cheap', { market_median_sqm: 30000 });
      await addListing('dear', { market_median_sqm: 20000 });
      await addListing('excluded', { market_median_sqm: 30000, address: 'Vej 1, Vollsmose' });
      await sendDueDigests(NOW);
      expect(names('new')).toEqual(['cheap']);
    });

    it('reports drops and what went offline, watched homes first', async () => {
      const old = { created_at: SLOT - 20 * DAY };
      await addListing('dropped', { ...old, price: 900000 });
      const readings = [
        [SLOT - 20 * DAY, 1000000],
        [SLOT - DAY, 900000],
      ];
      for (const [observedAt, price] of readings) {
        await db.execute(
          `INSERT INTO listing_price_history (id, listing_id, price, observed_at) VALUES (?, 'dropped', ?, ?)`,
          [String(observedAt), price, observedAt],
        );
      }
      await addListing('gone', { ...old, is_active: 0, inactive_since: SLOT - DAY });
      await addListing('gone watched', { ...old, is_active: 0, inactive_since: SLOT - 3 * DAY });
      await db.execute(`INSERT INTO watch_list (id, listing_id, user_id) VALUES ('w1', 'gone watched', 'u1')`);
      await sendDueDigests(NOW);
      expect(names('priceDrops')).toEqual(['dropped']);
      expect(names('gone')).toEqual(['gone watched', 'gone']);
    });

    it('keeps the digest of a job saved without mentioning it, and removes it for null', async () => {
      await saveJob({ digestConfig: undefined });
      expect((await getJob('j1')).digestConfig).toEqual(digestConfig());
      await saveJob({ digestConfig: null });
      expect((await getJob('j1')).digestConfig).toBeNull();
    });

    it('counts a channel only the digest uses, and one both use once', async () => {
      expect(await getJobsUsingChannel(channel)).toEqual([{ id: 'j1', name: 'Odense' }]);
      await saveJob({ notificationAdapter: [{ configuredAdapterId: channel }] });
      expect(await getUsageCounts()).toEqual(new Map([[channel, 1]]));
      await saveJob({ digestConfig: null });
      expect(await getUsageCounts()).toEqual(new Map());
    });

    describe('send now', () => {
      it('sends the last seven days and leaves the schedule alone', async () => {
        await addListing('today', { created_at: Date.now() - DAY });
        expect(await sendDigestNow(OWNER, 'j1', [channel])).toEqual({ ok: true, sent: 1, failed: 0 });
        expect(names('new')).toEqual(['today']);
        expect(await lastSent()).toBeNull();
      });

      it('refuses strangers, foreign channels and an empty list, and says when nothing got through', async () => {
        const foreign = await upsertChannel({ userId: 'u2', adapterId: 'smtp', name: 'Theirs', fields: {} });
        expect(await sendDigestNow({ id: 'u2' }, 'j1', [channel])).toMatchObject({ reason: 'forbidden' });
        expect(await sendDigestNow(OWNER, 'j1', [foreign])).toMatchObject({ reason: 'forbidden' });
        expect(await sendDigestNow(OWNER, 'j1', ['nope'])).toMatchObject({ reason: 'invalid' });
        expect(await sendDigestNow(OWNER, 'j1', [])).toMatchObject({ reason: 'invalid' });
        expect(sent.calls).toEqual([]);
        sent.fail = true;
        expect(await sendDigestNow(OWNER, 'j1', [channel])).toMatchObject({ ok: false, reason: 'failed' });
      });
    });
  });
});
