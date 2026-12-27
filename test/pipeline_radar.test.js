/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { vi, describe, it, expect, beforeEach } from 'vitest';
import path from 'path';
import { forEachDialect } from './helpers/testDb.js';

/*
 * The price-drop radar end to end: a job run over a page of adverts, against a real schema on both
 * databases. What counts is what the job's owner is told and what stays on record.
 */

const root = path.resolve('.');
const DAY = 24 * 60 * 60 * 1000;
const LINK = 'https://www.realtor.dk/sag/';

forEachDialect((dialect) =>
  describe(`the price-drop radar on ${dialect}`, () => {
    let db;
    let storage;
    let returns;
    let notify;
    let Fredy;
    let job;
    let attachScores;

    beforeEach(async () => {
      job = { id: 'job-1', userId: 'user-1', notificationAdapter: [{ id: 'console' }] };
      attachScores = vi.fn(async (rows) =>
        rows.map((row) => ({ ...row, score: { total: row.price > 2_500_000 ? 40 : 80 } })),
      );
      vi.resetModules();
      vi.doMock(root + '/lib/services/storage/settingsStorage.js', async (importOriginal) => ({
        ...(await importOriginal()),
        getSettings: async () => ({ priceChangeThresholdPercent: 1 }),
        getUserSettings: () => ({ language: 'en' }),
      }));
      vi.doMock(root + '/lib/services/storage/jobStorage.js', () => ({ getJob: () => job }));
      vi.doMock(root + '/lib/notification/notify.js', () => ({
        send: vi.fn(() => []),
        sendPriceChange: vi.fn(() => []),
      }));
      vi.doMock(root + '/lib/services/score/context.js', () => ({ attachScores }));
      vi.doMock(root + '/lib/services/listings/previewCaptureQueue.js', () => ({ enqueuePreviewCapture: vi.fn() }));
      vi.doMock(root + '/lib/services/translation/translateService.js', () => ({
        translateDescriptions: async () => ({ attempted: 0, skipped: 0 }),
      }));
      vi.doMock(root + '/lib/services/geocoding/geoCodingService.js', () => ({ geocodeAddress: async () => null }));

      storage = await import(root + '/lib/services/storage/listingsStorage.js');
      returns = await import(root + '/lib/services/storage/marketReturnStorage.js');
      db = await (await import(root + '/test/helpers/testDb.js')).createTestDb({ dialect });
      await db.execute(`INSERT INTO users (id, username, password) VALUES ('user-1', 'user-1', 'x')`);
      await db.execute(`INSERT INTO jobs (id, user_id, name) VALUES ('job-1', 'user-1', 'Job')`);
      notify = await import(root + '/lib/notification/notify.js');
      Fredy = (await import(root + '/lib/FredyPipelineExecutioner.js')).default;
    });

    const home = (id, price, overrides = {}) => ({
      id,
      price,
      size: 120,
      rooms: 4,
      title: 'Villa ved skoven',
      address: `Bakkegade ${id.length}${id.charCodeAt(0)}, 3400 Hillerød`,
      link: LINK + id,
      ...overrides,
    });

    /** One run of the job over a page of adverts. The hash leaves the price out, as Boligsiden's does. */
    const run = async (page, { provider = 'boligsiden', priceTracking = { fromSearch: true } } = {}) => {
      notify.send.mockClear();
      notify.sendPriceChange.mockClear();
      const cache = { checkAndAddEntry: () => false };
      const config = {
        url: 'https://api.boligsiden.dk/search/cases',
        requiredFieldNames: ['id', 'title', 'link'],
        getListings: async () => page.map((advert) => ({ ...advert })),
        normalize: (advert) => advert,
        filter: () => true,
        priceTracking,
      };
      await new Fredy(config, job, provider, cache, undefined).execute();
      return {
        announced: notify.send.mock.calls.flatMap(([, listings]) => listings.map((l) => l.title)),
        changed: notify.sendPriceChange.mock.calls.flatMap(([, changes]) => changes),
      };
    };
    const idOf = async (hash) => (await db.get(`SELECT id FROM listings WHERE hash = @hash`, { hash })).id;
    const takeOffline = async (hash, days) =>
      await storage.deactivateListings([await idOf(hash)], Date.now() - days * DAY);
    const events = async () => await returns.getBackOnMarketEvents('job-1');
    const pricesOf = async (hash) => (await storage.getPriceHistory(await idOf(hash))).map((p) => p.price);

    describe('price drops', () => {
      it('notices a drop the hash does not show, for a job without a radar too', async () => {
        await run([home('a', 3_000_000)]);
        const { announced, changed } = await run([home('a', 2_850_000)]);

        expect(announced).toEqual([]);
        expect(changed).toHaveLength(1);
        expect(changed[0]).toMatchObject({ changeHeadline: 'Price reduced', changePercent: '-5.0 %' });
        expect(await pricesOf('a')).toEqual([3_000_000, 2_850_000]);
        // The new price is stored, so the next run has nothing left to tell.
        expect((await run([home('a', 2_850_000)])).changed).toEqual([]);
      });

      it('does not compare prices for a provider whose search does not vouch for them', async () => {
        await run([home('a', 3_000_000)], { priceTracking: null });
        expect((await run([home('a', 2_850_000)], { priceTracking: null })).changed).toEqual([]);
      });

      it('stays silent about a rise, but records it', async () => {
        job.radarConfig = { minDropPct: 0 };
        await run([home('a', 3_000_000)]);
        expect((await run([home('a', 3_300_000)])).changed).toEqual([]);
        expect(await pricesOf('a')).toEqual([3_000_000, 3_300_000]);
      });

      it('goes by the smallest drop of the radar, above and below the threshold of the instance', async () => {
        job.radarConfig = { minDropPct: 5 };
        await run([home('a', 1000), home('bb', 1000)]);
        const first = await run([home('a', 960), home('bb', 940)]);
        expect(first.changed.map((c) => c.id)).toEqual([await idOf('bb')]);

        job.radarConfig = { minDropPct: 0 };
        const second = await run([home('a', 955), home('bb', 940)]);
        expect(second.changed.map((c) => c.id)).toEqual([await idOf('a')]);
      });

      it('reports watched listings, and with a minimum score the well scoring ones as well', async () => {
        await run([home('a', 3_000_000), home('bb', 3_000_000), home('ccc', 2_000_000)]);
        await db.execute(`INSERT INTO watch_list (id, listing_id, user_id) VALUES ('w1', @id, 'user-1')`, {
          id: await idOf('a'),
        });
        const reported = async (prices) =>
          (await run([home('a', prices[0]), home('bb', prices[1]), home('ccc', prices[2])])).changed
            .map((c) => c.id)
            .sort();

        job.radarConfig = { watched: true };
        expect(await reported([2_900_000, 2_900_000, 1_800_000])).toEqual([await idOf('a')]);

        job.radarConfig = { watched: true, minScore: 70 };
        expect(await reported([2_800_000, 2_800_000, 1_600_000])).toEqual([await idOf('a'), await idOf('ccc')].sort());

        job.radarConfig = { minScore: 70 };
        expect(await reported([2_700_000, 2_700_000, 1_400_000])).toEqual([await idOf('ccc')]);
      });
    });

    describe('back on the market', () => {
      const address = 'Bakkegade 23, 3400 Hillerød';

      beforeEach(() => {
        job.radarConfig = { backOnMarket: true };
      });

      it('puts a gone advert online again and says for how long it was gone', async () => {
        await run([home('a', 3_000_000)]);
        await takeOffline('a', 63);

        const { announced, changed } = await run([home('a', 2_700_000)]);

        expect(announced).toEqual([]);
        expect(changed).toHaveLength(1);
        expect(changed[0]).toMatchObject({
          kind: 'backOnMarket',
          changeHeadline: 'Back on the market after 63 days',
          changePercent: '-10.0 %',
        });
        const row = await db.get(`SELECT is_active, inactive_since, activity_is_manual, price FROM listings`);
        expect(row).toMatchObject({ is_active: 1, inactive_since: null, activity_is_manual: 0, price: 2_700_000 });
        expect(await events()).toMatchObject([
          { listingId: await idOf('a'), previousListingId: null, oldPrice: 3_000_000, newPrice: 2_700_000 },
        ]);
        // Once, not on every run from now on.
        expect((await run([home('a', 2_700_000)])).changed).toEqual([]);
      });

      it('corrects a wrong alive check without a word', async () => {
        await run([home('a', 3000)]);
        await takeOffline('a', 0.1);
        expect((await run([home('a', 3000)])).changed).toEqual([]);
        expect((await db.get(`SELECT is_active FROM listings`)).is_active).toBe(1);
        expect(await events()).toEqual([]);
      });

      it('leaves gone adverts alone for a job that did not ask', async () => {
        job.radarConfig = { watched: true };
        await run([home('a', 3000)]);
        await takeOffline('a', 63);
        expect((await run([home('a', 3000)])).changed).toEqual([]);
        expect(await events()).toEqual([]);
      });

      it('leaves out a home that came back above the price limit, and one the user hid', async () => {
        job.specFilter = { maxPrice: 3000 };
        await run([home('a', 2900), home('bb', 2900)]);
        await takeOffline('a', 63);
        await takeOffline('bb', 63);
        await storage.deleteListingsById([await idOf('bb')]);
        expect((await run([home('a', 3200), home('bb', 2900)])).changed).toEqual([]);
      });

      it('announces a home under a new advert as back instead of as new', async () => {
        await run([home('old', 3_000_000, { address })]);
        await takeOffline('old', 30);

        // Another realtor, another headline, the same house.
        const again = home('new', 2_800_000, { address, title: 'Charmerende familiehus' });
        const { announced, changed } = await run([again, home('else', 1_000_000, { title: 'Noget andet' })]);

        expect(announced).toEqual(['Noget andet']);
        expect(changed).toHaveLength(1);
        expect(changed[0]).toMatchObject({
          id: await idOf('new'),
          changeHeadline: 'Back on the market after 30 days',
          changePercent: '-6.7 %',
        });
        expect(await events()).toMatchObject([
          { listingId: await idOf('new'), previousListingId: await idOf('old'), link: LINK + 'new' },
        ]);
      });

      it('takes the neighbour for new in a block with several homes of one size', async () => {
        await run([
          home('one', 3000, { address, title: 'Altan mod syd' }),
          home('two', 3000, { address, title: 'Nyt badeværelse' }),
        ]);
        await takeOffline('one', 30);
        const { announced, changed } = await run([home('three', 3000, { address, title: 'Udsigt over søen' })]);
        expect(announced).toEqual(['Udsigt over søen']);
        expect(changed).toEqual([]);
      });

      it('gives the events of a period, and drops them with the listing', async () => {
        await run([home('a', 3000)]);
        const listingId = await idOf('a');
        for (const returnedAt of [1000, 2000, 3000]) {
          await returns.recordMarketReturn({ listingId, returnedAt, offlineSince: 500 });
        }
        const at = async (period) => (await returns.getBackOnMarketEvents('job-1', period)).map((e) => e.returnedAt);
        expect(await at()).toEqual([3000, 2000, 1000]);
        expect(await at({ since: 2000 })).toEqual([3000, 2000]);
        expect(await at({ since: 1000, until: 3000 })).toEqual([2000, 1000]);
        expect((await returns.getMarketReturnsOfListing(listingId)).map((e) => e.returnedAt)).toEqual([
          1000, 2000, 3000,
        ]);
        await db.execute(`DELETE FROM listings WHERE id = @listingId`, { listingId });
        expect(await db.query(`SELECT id FROM listing_market_return`)).toEqual([]);
      });
    });
  }),
);
