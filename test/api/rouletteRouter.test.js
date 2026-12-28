/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import http from 'node:http';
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
import logger from '../../lib/services/logger.js';
import { getJob, updateJobFilters } from '../../lib/services/storage/jobStorage.js';
import {
  countUnratedListings,
  getListingById,
  getUnratedListings,
} from '../../lib/services/storage/listingsStorage.js';
import { getUserSettings, upsertSettings } from '../../lib/services/storage/settingsStorage.js';
import { getRatings, getSuggestions } from '../../lib/services/roulette/rouletteService.js';
import { normalizeFeedback, normalizeProposals } from '../../lib/mcp/mcpNormalizer.js';
import { attachScores } from '../../lib/services/score/context.js';
import { addUsers, createTestDb, forEachDialect } from '../helpers/testDb.js';

forEachDialect((dialect) => {
  describe(`the roulette API (${dialect})`, () => {
    let app;

    /** Ask as one of the users. */
    const ask = async (user, method, url, payload) => {
      const response = await app.inject({ method, url, payload, headers: { 'x-user': user } });
      return { status: response.statusCode, body: response.json() };
    };
    const rate = (user, listingId, verdict, extra = {}) =>
      ask(user, 'POST', '/ratings', { listingId, verdict, ...extra });
    const pending = async (user) => (await ask(user, 'GET', '/proposals')).body.proposals;

    const addJob = (id, owner, sharedWith = []) =>
      db.execute(
        `INSERT INTO jobs (id, user_id, name, enabled, deal_type, spec_filter, shared_with_user, provider)
         VALUES (?, ?, ?, 1, 'buy', ?, ?, '[]')`,
        [id, owner, id, JSON.stringify({ maxPrice: 6000000, minSize: 100 }), JSON.stringify(sharedWith)],
      );
    const addListing = (id, extra = {}) => {
      const row = { job: 'home', price: 5000000, size: 120, outside: null, created: 1, ...extra };
      return db.execute(
        `INSERT INTO listings (id, hash, provider, job_id, title, address, price, currency, size, created_at,
                               is_active, manually_deleted, outside_filter)
         VALUES (?, ?, 'boligsiden', ?, ?, ?, ?, 'DKK', ?, ?, 1, 0, ?)`,
        [
          id,
          id,
          row.job,
          id,
          row.address ?? 'Vej 1, 2600 Glostrup',
          row.price,
          row.size,
          row.created,
          row.outside == null ? null : JSON.stringify(row.outside),
        ],
      );
    };

    beforeEach(async () => {
      vi.clearAllMocks();
      await createTestDb({ dialect });
      await addUsers('ana', 'bo', 'eve');
      await db.execute(`UPDATE users SET is_admin = 1 WHERE id = 'eve'`);
      await addJob('home', 'ana', ['bo']);
      app = Fastify();
      app.addHook('onRequest', async (request) => {
        const id = request.headers['x-user'];
        request.session = { currentUser: id };
        request.currentUser = { id, isAdmin: id === 'eve' };
      });
      await app.register(roulettePlugin);
    });

    afterEach(() => app.close());

    it('deals a card, stores the verdict and moves on', async () => {
      await addListing('a', { created: 2 });
      await addListing('b');
      const first = (await ask('ana', 'GET', '/next')).body;
      expect(first).toMatchObject({ left: 2, rated: 0, jobs: [{ id: 'home', dealType: 'buy' }] });
      expect(first.card.members.map((member) => member.name)).toEqual(['ana', 'bo']);
      expect(first.card.score.groups).toHaveLength(6);

      expect((await rate('ana', first.card.id, 'pass', { reasons: ['notFun'], note: '  dark  ' })).status).toBe(200);
      const second = (await ask('ana', 'GET', '/next')).body;
      expect(second).toMatchObject({ left: 1, rated: 1 });
      expect(second.card.id).not.toBe(first.card.id);

      const stored = await db.get(`SELECT * FROM listing_feedback WHERE listing_id = ?`, [first.card.id]);
      expect(stored).toMatchObject({ user_id: 'ana', job_id: 'home', verdict: 'pass', note: 'dark' });
      expect(JSON.parse(stored.snapshot)).toMatchObject({
        listing: { price: 5000000, size: 120, currency: 'DKK' },
        metrics: { 'home.size': { raw: 120 } },
      });
    });

    it('puts what the other person rated first, and one put aside last', async () => {
      await addListing('a');
      await addListing('b');
      await rate('bo', 'b', 'explore');
      const { card } = (await ask('ana', 'GET', '/next')).body;
      expect(card).toMatchObject({ id: 'b', ratedByOther: true });
      expect(JSON.stringify(card)).not.toContain('explore');
      expect((await ask('ana', 'GET', '/next?skip=b')).body.card.id).toBe('a');
      expect((await ask('ana', 'GET', '/next?skip=a,b')).body).toMatchObject({ card: null, left: 2 });
    });

    it('counts everything left, and reaches past the newest ones once those are skipped', async () => {
      for (let i = 0; i < 5; i++) await addListing(`l${i}`, { created: i });
      const params = { jobIds: ['home'], userId: 'ana', limit: 2 };
      expect((await getUnratedListings(params)).map((row) => row.id)).toEqual(['l4', 'l3']);
      expect((await getUnratedListings({ ...params, skip: ['l4', 'l3'] })).map((row) => row.id)).toEqual(['l2', 'l1']);
      await rate('ana', 'l0', 'pass');
      expect(await countUnratedListings(params)).toBe(4);
    });

    it('says how far outside the filters a card is', async () => {
      const outside = [{ limit: 'maxPrice', bound: 6000000, value: 6600000, by: 0.1 }];
      await addListing('out', { price: 6600000, outside });
      expect((await ask('ana', 'GET', '/next')).body.card.outside).toEqual(outside);
    });

    it('stars a yes, and takes only its own star back', async () => {
      await addListing('a');
      await addListing('b');
      const watched = async (id) => (await getListingById(id, 'ana')).isWatched;
      await rate('ana', 'a', 'explore');
      expect(await watched('a')).toBe(1);
      await rate('ana', 'a', 'pass');
      expect(await watched('a')).toBe(0);
      await rate('ana', 'a', 'explore');
      await rate('ana', 'a', 'explore', { note: 'still' });
      expect((await ask('ana', 'DELETE', '/ratings/a')).status).toBe(200);
      expect(await watched('a')).toBe(0);

      await db.execute(`INSERT INTO watch_list (id, listing_id, user_id) VALUES ('w', 'b', 'ana')`);
      await rate('ana', 'b', 'explore');
      await rate('ana', 'b', 'pass');
      await ask('ana', 'DELETE', '/ratings/b');
      expect(await watched('b')).toBe(1);
      expect((await ask('ana', 'DELETE', '/ratings/b')).status).toBe(404);
    });

    it('refuses what does not belong to the user or makes no sense', async () => {
      await addListing('a');
      // An admin can see every listing, but is not part of this household.
      expect((await rate('eve', 'a', 'pass')).status).toBe(404);
      expect((await rate('ana', 'nothing', 'pass')).status).toBe(404);
      expect((await rate('ana', 'a', 'maybe')).status).toBe(400);
      expect((await rate('ana', 'a', 'pass', { reasons: ['purple'] })).status).toBe(400);
      expect((await rate('ana', 'a', 'pass', { note: 5 })).status).toBe(400);
      expect((await ask('eve', 'GET', '/next')).body).toMatchObject({ card: null, jobs: [] });
      expect((await ask('ana', 'GET', '/proposals?status=odd')).status).toBe(400);
    });

    it('lists what the two do not agree on', async () => {
      await addListing('a');
      await addListing('b');
      await rate('ana', 'a', 'explore');
      await rate('ana', 'b', 'pass');
      await rate('bo', 'b', 'pass');
      expect((await ask('ana', 'GET', '/disagreements')).body).toEqual([]);
      await rate('bo', 'a', 'pass', { reasons: ['badArea'], note: 'motorway' });
      const [only, ...rest] = (await ask('ana', 'GET', '/disagreements')).body;
      expect(rest).toEqual([]);
      expect(only).toMatchObject({ id: 'a', opposite: true });
      expect(only.ratings.find((entry) => entry.name === 'bo')).toMatchObject({ verdict: 'pass', note: 'motorway' });
      expect((await ask('bo', 'GET', '/counts')).body.disagreements).toBe(1);
      expect((await ask('eve', 'GET', '/disagreements')).body).toEqual([]);
    });

    /** Two people liking three homes past the max price. */
    async function likeOutside() {
      for (const [id, price] of Object.entries({ x: 6200000, y: 6300000, z: 6480000 })) {
        await addListing(id, { price, outside: [{ limit: 'maxPrice', bound: 6000000, value: price, by: 0.05 }] });
      }
      await rate('ana', 'x', 'explore');
      await rate('bo', 'y', 'explore');
      await rate('bo', 'z', 'explore');
    }

    it('suggests a wider limit to both, and either may accept it', async () => {
      await likeOutside();
      const [forAna] = await pending('ana');
      const [forBo] = await pending('bo');
      expect(forAna.id).toBe(forBo.id);
      expect(forAna.people).toEqual([
        { name: 'ana', isMe: true },
        { name: 'bo', isMe: false },
      ]);
      expect(forAna.listings).toHaveLength(3);
      expect(await pending('eve')).toEqual([]);
      expect((await ask('eve', 'POST', `/proposals/${forAna.id}/accept`)).status).toBe(404);

      expect((await ask('bo', 'POST', `/proposals/${forBo.id}/accept`)).body).toEqual({ ok: true });
      const job = await getJob('home');
      expect(job.specFilter).toEqual({ maxPrice: 6500000, minSize: 100 });
      expect(job).toMatchObject({ name: 'home', userId: 'ana', shared_with_user: ['bo'] });
      // What it now covers are ordinary listings.
      expect((await getListingById('z', 'ana')).outside_filter).toBeNull();
      expect(await pending('ana')).toEqual([]);
      expect((await ask('ana', 'POST', `/proposals/${forAna.id}/accept`)).status).toBe(409);
      const [accepted] = (await ask('ana', 'GET', '/proposals?status=accepted')).body.proposals;
      expect(accepted.decidedByName).toBe('bo');
    });

    it('does not apply a suggestion about a limit that has moved', async () => {
      await likeOutside();
      const [proposal] = await pending('ana');
      await updateJobFilters('home', { specFilter: { maxPrice: 6250000 } });
      expect((await ask('ana', 'POST', `/proposals/${proposal.id}/accept`)).status).toBe(409);
      expect((await getJob('home')).specFilter).toEqual({ maxPrice: 6250000 });
      // Two liked homes past the new limit are not enough to go on.
      expect(await pending('ana')).toEqual([]);
    });

    it('withdraws a suggestion whose ratings were taken back', async () => {
      await likeOutside();
      await ask('bo', 'DELETE', '/ratings/z');
      expect(await pending('ana')).toEqual([]);
    });

    it('brings a dismissed suggestion back only on twice the evidence', async () => {
      await likeOutside();
      const [proposal] = await pending('ana');
      expect((await ask('ana', 'POST', `/proposals/${proposal.id}/dismiss`)).status).toBe(200);
      for (const id of ['p', 'q', 'r']) {
        expect(await pending('ana')).toEqual([]);
        await addListing(id, { price: 6400000 });
        await rate('ana', id, 'explore');
      }
      expect(await pending('ana')).toHaveLength(1);
    });

    it('keeps an accepted score change to the person who made it', async () => {
      for (const [id, size] of Object.entries({ a: 112, b: 116, c: 120, d: 124 })) {
        await addListing(id, { size });
        await rate('ana', id, 'pass', { reasons: ['tooSmall'] });
      }
      const proposal = (await pending('ana')).find((entry) => entry.kind === 'score_target');
      // Bo is shown what is about the job, never what is about Ana's score.
      expect((await pending('bo')).filter((entry) => entry.kind === 'score_target')).toEqual([]);
      expect((await ask('bo', 'POST', `/proposals/${proposal.id}/accept`)).status).toBe(404);

      const sizeWorst = async (userId) => {
        const [{ score }] = await attachScores([await getListingById('a', userId)], { userId });
        return score.groups.find((group) => group.id === 'home').metrics.find((metric) => metric.key === 'home.size')
          .worst;
      };
      const before = await sizeWorst('ana');
      expect((await ask('ana', 'POST', `/proposals/${proposal.id}/accept`)).status).toBe(200);
      expect(await sizeWorst('ana')).toBeGreaterThan(before);
      expect(await sizeWorst('bo')).toBe(before);
      expect((await getJob('home')).scoreConfig).toBeNull();
      expect((await pending('ana')).filter((entry) => entry.target === proposal.target)).toEqual([]);
    });

    it('keeps a rating when its listing is purged', async () => {
      await addListing('a');
      await rate('ana', 'a', 'pass');
      await db.execute(`DELETE FROM listings WHERE id = 'a'`);
      expect((await db.get(`SELECT listing_id FROM listing_feedback`)).listing_id).toBeNull();
      expect((await ask('ana', 'GET', '/next')).body.rated).toBe(1);
    });

    describe('with a local LLM', () => {
      let server;
      let requests;
      let answer;

      beforeEach(async () => {
        requests = [];
        server = http.createServer((request, response) => {
          let body = '';
          request.on('data', (chunk) => (body += chunk));
          request.on('end', () => {
            requests.push(JSON.parse(body));
            response.end(JSON.stringify({ message: { role: 'assistant', content: answer } }));
          });
        });
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        await upsertSettings({ llmBaseUrl: `http://127.0.0.1:${server.address().port}`, llmModel: 'llama3.1' });
      });

      afterEach(async () => {
        // The settings cache outlives the database of a test.
        await upsertSettings({ llmBaseUrl: null, llmModel: null });
        await new Promise((resolve) => server.close(resolve));
      });

      const tagsOf = async (id) =>
        JSON.parse((await db.get(`SELECT note_tags FROM listing_feedback WHERE listing_id = ?`, [id])).note_tags);

      it('reads a note into reasons and tags, and suggests a tag that recurs', async () => {
        answer = JSON.stringify({ reasons: ['tooFar', 'invented'], tags: ['Dark', '<b>x</b>'] });
        for (const id of ['a', 'b', 'c']) {
          await addListing(id);
          await rate('ana', id, 'pass', { note: 'no light at all' });
          await vi.waitFor(async () => expect(await tagsOf(id)).toEqual({ reasons: ['tooFar'], tags: ['dark'] }));
        }
        const sent = JSON.parse(requests[0].messages[1].content);
        expect(sent).toMatchObject({ note: 'no light at all', advert: { title: 'a', postcode: '2600' } });
        expect(JSON.stringify(requests[0])).not.toMatch(/ana|Vej 1/);

        const chip = await vi.waitFor(async () => {
          const found = (await pending('ana')).find((entry) => entry.kind === 'reason_chip');
          expect(found).toBeDefined();
          return found;
        });
        expect(await pending('bo')).toEqual([]);
        expect((await ask('ana', 'POST', `/proposals/${chip.id}/accept`)).status).toBe(200);
        expect((await getUserSettings('ana')).roulette_reasons).toEqual(['dark']);
        expect((await ask('ana', 'GET', '/next')).body.customReasons).toEqual(['dark']);
        await addListing('d');
        expect((await rate('ana', 'd', 'pass', { reasons: ['dark'] })).status).toBe(200);
      });

      it('leaves a note alone when the answer is not what was asked for', async () => {
        answer = 'Sure! Here you go';
        await addListing('a');
        await rate('ana', 'a', 'pass', { note: 'dark' });
        await vi.waitFor(() => expect(logger.warn).toHaveBeenCalled());
        expect(await tagsOf('a')).toBeNull();
      });

      it('drafts a job that is created switched off', async () => {
        for (const id of ['a', 'b', 'c', 'd', 'e']) {
          expect((await ask('ana', 'POST', '/draft-job')).status).toBe(409);
          await addListing(id);
          await rate('ana', id, 'explore');
        }
        await db.execute(`UPDATE jobs SET provider = ? WHERE id = 'home'`, [
          JSON.stringify([{ id: 'boligsiden', url: 'https://www.boligsiden.dk/tilsalg?secret=1' }]),
        ]);
        answer = JSON.stringify({
          action: 'create',
          job: 1,
          name: 'Small houses',
          maxPrice: 4000000,
          minSize: 90,
          minRooms: null,
          rationale: 'All of them have a garden.',
        });
        expect((await ask('ana', 'POST', '/draft-job')).body).toEqual({ ok: true, suggested: true });
        expect(JSON.stringify(requests)).not.toMatch(/boligsiden\.dk/);
        const [proposal] = await pending('ana');
        expect(proposal).toMatchObject({ kind: 'new_job', rationale: 'All of them have a garden.' });
        const { body } = await ask('ana', 'POST', `/proposals/${proposal.id}/accept`);
        expect(await getJob(body.jobId)).toMatchObject({
          name: 'Small houses',
          enabled: false,
          userId: 'ana',
          shared_with_user: ['bo'],
          dealType: 'buy',
          specFilter: { maxPrice: 4000000, minSize: 90 },
        });
      });

      it('drops a draft that names no job or changes nothing', async () => {
        for (const id of ['a', 'b', 'c', 'd', 'e']) {
          await addListing(id);
          await rate('ana', id, 'explore');
        }
        const base = { action: 'change', job: 1, name: '', minSize: null, minRooms: null, rationale: '' };
        for (const wrong of [{ job: 7 }, { maxPrice: 6000000 }, { maxPrice: -5 }, { action: 'delete' }]) {
          answer = JSON.stringify({ ...base, maxPrice: null, ...wrong });
          expect((await ask('ana', 'POST', '/draft-job')).body).toEqual({ ok: true, suggested: false });
        }
      });
    });

    it('lets an assistant read the ratings and suggestions of the own jobs only', async () => {
      const outside = [{ limit: 'maxPrice', bound: 6000000, value: 6600000, by: 0.1 }];
      for (const id of ['a', 'b', 'c', 'd']) {
        await addListing(id, { price: 6600000, outside, address: `Vej ${id}, 2600 Glostrup` });
        await rate('ana', id, 'explore', { note: 'a | b' });
      }
      const text = (result) => result.content[0].text;
      const seen = text(normalizeFeedback(await getRatings('bo', { limit: 3 })));
      expect(seen.match(/worth exploring/g)).toHaveLength(3);
      expect(seen).toContain('| ana |');
      expect(seen).toContain('a \\| b');
      expect(await getRatings('bo', { verdict: 'pass', limit: 50 })).toEqual([]);
      expect(await getRatings('eve', { limit: 50 })).toEqual([]);
      expect(await getRatings('eve', { jobId: 'home', limit: 50 })).toEqual([]);

      const suggested = text(normalizeProposals(await getSuggestions('bo', 'pending'), 'pending'));
      expect(suggested).toMatch(/limit maxPrice:\*\* 6000000 → \d+ \(DKK money\)/);
      expect(text(normalizeProposals(await getSuggestions('eve', 'pending'), 'pending'))).toContain('No pending');
    });

    it('offers no LLM where none is set up', async () => {
      expect((await ask('ana', 'GET', '/proposals')).body.llm).toBe(false);
      expect((await ask('ana', 'POST', '/draft-job')).status).toBe(503);
    });
  });
});
