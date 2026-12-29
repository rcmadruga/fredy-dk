/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { getUsers } from '../storage/userStorage.js';
import { getListingById, userCanAccessListing } from '../storage/listingsStorage.js';
import { attachScores } from '../score/context.js';
import logger from '../logger.js';

/**
 * What the other people with access to a listing make of it: their thumb and their own "fits you"
 * number, each worked out with their own settings. Somebody with neither is left out.
 *
 * @param {string} listingId
 * @param {string} viewerId
 * @returns {Promise<Array<{name: string, thumb: 1|-1|null, score: number|null}>>} Fail-soft: empty on error.
 */
export async function othersOn(listingId, viewerId) {
  try {
    const others = [];
    for (const user of await getUsers()) {
      if (user.id === viewerId || !(await userCanAccessListing(listingId, user.id, user.isAdmin))) continue;
      const listing = await getListingById(listingId, user.id, user.isAdmin, { includeGeometry: false });
      if (listing == null) continue;
      const [{ fit }] = await attachScores([listing], { userId: user.id });
      if (fit?.thumb != null || fit?.score != null) {
        others.push({ name: user.username, thumb: fit.thumb, score: fit.score });
      }
    }
    return others;
  } catch (error) {
    logger.error('Could not read what others make of a listing', error?.message);
    return [];
  }
}
