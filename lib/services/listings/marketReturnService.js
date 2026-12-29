/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { getListingsOfSimilarSize, reactivateListings } from '../storage/listingsStorage.js';
import { recordMarketReturn } from '../storage/marketReturnStorage.js';
import { compareHomes } from '../similarity-check/listingFingerprint.js';

/** @import { PriceChange } from '../../utils/formatListing.js' */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How long a home has to have been gone before its return is news. The alive check gets an advert
 * wrong now and then, and the next run of the job finds it still in the portal's search; that row is
 * put right without a word.
 */
export const MIN_OFFLINE_MS = DAY_MS;

/**
 * @param {unknown} price
 * @returns {number|null} The price when it is one, rounded the way stored prices are compared.
 */
const usablePrice = (price) => (Number.isFinite(price) && price > 0 ? Math.round(price) : null);

/**
 * Put the event on record and word it for the notification.
 *
 * @param {Object} params
 * @param {Object} params.listing The listing that is online now, with `id`, `price` and `job_id`.
 * @param {string|null} params.previousListingId
 * @param {number} params.offlineSince
 * @param {number|null} params.oldPrice
 * @param {number} params.now
 * @returns {Promise<PriceChange>}
 */
async function reportReturn({ listing, previousListingId, offlineSince, oldPrice, now }) {
  const before = usablePrice(oldPrice);
  const after = usablePrice(listing.price);
  await recordMarketReturn({
    listingId: listing.id,
    previousListingId,
    returnedAt: now,
    offlineSince,
    oldPrice: before,
    newPrice: after,
  });
  const changePercent = before != null && after != null ? ((after - before) / before) * 100 : 0;
  return {
    kind: 'backOnMarket',
    offlineDays: Math.max(1, Math.round((now - offlineSince) / DAY_MS)),
    listing,
    oldPrice: before,
    newPrice: after,
    changePercent,
    direction: changePercent === 0 ? 'same' : changePercent < 0 ? 'down' : 'up',
  };
}

/**
 * An advert Fredy took for gone is in the portal's search again.
 *
 * Its row goes back to being online either way, and stays under the alive check.
 *
 * @param {Object} row The stored row, as it was before this run touched it.
 * @param {number|null} price The price the search shows now.
 * @param {number} [now=Date.now()]
 * @returns {Promise<PriceChange|null>} What to tell the user, null when it was not gone long enough.
 */
export async function returnStoredListing(row, price, now = Date.now()) {
  await reactivateListings([row.id], { manual: false, now });
  if (row.inactive_since == null || now - row.inactive_since < MIN_OFFLINE_MS) return null;
  return await reportReturn({
    listing: { ...row, price: usablePrice(price) ?? row.price },
    previousListingId: null,
    offlineSince: row.inactive_since,
    oldPrice: row.price,
    now,
  });
}

/**
 * Whether a listing that is new to the job is a home the job saw before, under an advert that has
 * since gone.
 *
 * Not when the home is still online under another advert: then it never left. Where only the door
 * agrees (see `compareHomes`), the match counts only if the job knows a single advert at it, because
 * a second one means a block with several homes of that size.
 *
 * @param {import('../similarity-check/listingFingerprint.js').SimilarityRecord} home
 * @param {import('../../types/listing.js').ParsedListing} listing The stored listing, with its row id.
 * @param {number} [now=Date.now()]
 * @returns {Promise<PriceChange|null>}
 */
export async function matchReturningHome(home, listing, now = Date.now()) {
  const known = [];
  for (const row of await getListingsOfSimilarSize(home.jobId, { size: home.size, rooms: home.rooms })) {
    if (row.id === listing.id) continue;
    const likeness = compareHomes(home, { ...row, jobId: row.job_id });
    if (likeness != null) known.push({ row, likeness, gone: row.is_active === 0 && row.inactive_since != null });
  }
  if (known.some(({ likeness, gone }) => likeness === 'same' && !gone)) return null;
  const atDoor = known.filter(({ likeness }) => likeness === 'door');
  const match = known.find(({ likeness }) => likeness === 'same') ?? (atDoor.length === 1 ? atDoor[0] : null);
  if (match == null || !match.gone || now - match.row.inactive_since < MIN_OFFLINE_MS) return null;
  return await reportReturn({
    listing: { ...listing, job_id: home.jobId, provider: home.provider },
    previousListingId: match.row.id,
    offlineSince: match.row.inactive_since,
    oldPrice: match.row.price,
    now,
  });
}
