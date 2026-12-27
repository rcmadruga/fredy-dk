/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { nanoid } from 'nanoid';
import db from './db.js';

/**
 * Homes that came back on the market (`listing_market_return`).
 *
 * Written by the pipeline (`services/listings/marketReturnService.js`), read by the listing details
 * and by anything that sums up a job's week.
 */

/**
 * @typedef {Object} MarketReturnEvent
 * @property {string} id
 * @property {string} listingId The listing that is online now.
 * @property {string|null} previousListingId The older listing of the same home, when it came back as
 *   a new advert. Null when the same advert came back. That listing may have been deleted since.
 * @property {number} returnedAt Epoch ms.
 * @property {number} offlineSince Epoch ms at which Fredy found the home gone.
 * @property {number|null} oldPrice The price before it went.
 * @property {number|null} newPrice The price it came back at.
 */

/** @typedef {MarketReturnEvent & {title: string|null, address: string|null, link: string|null, provider: string|null, currency: string, imageUrl: string|null}} JobMarketReturnEvent */

const EVENT_COLUMNS = `r.id, r.listing_id AS "listingId", r.previous_listing_id AS "previousListingId",
            r.returned_at AS "returnedAt", r.offline_since AS "offlineSince",
            r.old_price AS "oldPrice", r.new_price AS "newPrice"`;

/**
 * Record that a home is on the market again.
 *
 * @param {Omit<MarketReturnEvent, 'id'>} event
 * @returns {Promise<void>}
 */
export const recordMarketReturn = async ({
  listingId,
  previousListingId = null,
  returnedAt,
  offlineSince,
  oldPrice = null,
  newPrice = null,
}) => {
  await db.execute(
    `INSERT INTO listing_market_return (id, listing_id, previous_listing_id, returned_at, offline_since, old_price, new_price)
     VALUES (@id, @listingId, @previousListingId, @returnedAt, @offlineSince, @oldPrice, @newPrice)`,
    { id: nanoid(), listingId, previousListingId, returnedAt, offlineSince, oldPrice, newPrice },
  );
};

/**
 * The homes of one job that came back within a period, newest first, with what it takes to show them.
 *
 * Only jobs whose radar asks for it have any. Listings the user hid are left out.
 *
 * @param {string} jobId
 * @param {Object} [period]
 * @param {number} [period.since=0] Epoch ms, inclusive.
 * @param {number} [period.until] Epoch ms, exclusive. Defaults to no end.
 * @returns {Promise<JobMarketReturnEvent[]>}
 */
export const getBackOnMarketEvents = async (jobId, { since = 0, until = Number.MAX_SAFE_INTEGER } = {}) =>
  await db.query(
    `SELECT ${EVENT_COLUMNS},
            l.title, l.address, l.link, l.provider, l.currency, l.image_url AS "imageUrl"
     FROM listing_market_return r
            JOIN listings l ON l.id = r.listing_id
     WHERE l.job_id = @jobId
       AND l.manually_deleted = 0
       AND r.returned_at >= @since
       AND r.returned_at < @until
     ORDER BY r.returned_at DESC, r.id`,
    { jobId, since, until },
  );

/**
 * Every time one listing came back, oldest first.
 *
 * @param {string} listingId
 * @returns {Promise<MarketReturnEvent[]>}
 */
export const getMarketReturnsOfListing = async (listingId) =>
  await db.query(
    `SELECT ${EVENT_COLUMNS}
     FROM listing_market_return r
     WHERE r.listing_id = @listingId
     ORDER BY r.returned_at, r.id`,
    { listingId },
  );
