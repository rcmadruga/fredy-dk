/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { getJobs } from '../../services/storage/jobStorage.js';
import { countUnratedListings, getListingById, getUnratedListingId } from '../../services/storage/listingsStorage.js';
import { getListingGallery } from '../../services/storage/listingMediaStorage.js';
import { attachScores } from '../../services/score/context.js';

/** How many put-aside listings a request may name. */
const MAX_SKIPPED = 200;

/**
 * The roulette: one listing the signed-in user has not judged yet, at a time. The verdict is stored
 * through `POST /api/listings/:listingId/feedback`, the same as on the listing page.
 *
 * Mounted behind `authHook` under `/api/roulette`. It deals from the user's own and shared searches,
 * admins included: what somebody else looks for says nothing about their taste.
 *
 * @param {import('fastify').FastifyInstance} fastify
 */
export default async function roulettePlugin(fastify) {
  /** `skip` is a comma-separated list of listing ids. */
  fastify.get('/next', async (request) => {
    const userId = request.session.currentUser;
    const { jobId, skip } = request.query;
    const jobs = await getJobs({ includeDisabled: true, visibleTo: { id: userId, isAdmin: false } });
    const jobIds = jobs.map((job) => job.id).filter((id) => !jobId || id === jobId);
    const skipped = typeof skip === 'string' && skip !== '' ? skip.split(',').slice(-MAX_SKIPPED) : [];

    const nextId = await getUnratedListingId({ jobIds, userId, skip: skipped });
    let card = null;
    if (nextId != null) {
      const listing = await getListingById(nextId, userId, false, { includeGeometry: false });
      if (listing != null) {
        const [scored] = await attachScores([listing], { userId });
        card = { ...scored, images: await getListingGallery(listing.id, listing.image_url) };
      }
    }
    return {
      card,
      left: await countUnratedListings({ jobIds, userId }),
      jobs: jobs.map(({ id, name }) => ({ id, name })),
    };
  });
}
