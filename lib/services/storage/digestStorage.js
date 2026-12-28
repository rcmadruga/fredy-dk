/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import db from './db.js';
import { fromJson } from '../../utils.js';

/**
 * What the weekly digest reads and writes: which jobs have one, when it last went out, and the
 * listings and price readings of a job it is worked out from.
 */

/**
 * The running jobs that have a digest.
 *
 * @returns {Promise<Array<{id: string, config: import('../../utils/digest.js').DigestConfig, lastSentAt: number|null}>>}
 */
export const getDigestSchedules = async () => {
  const rows = await db.query(
    `SELECT id, digest_config AS "config", digest_last_sent_at AS "lastSentAt"
     FROM jobs
     WHERE enabled = 1 AND digest_config IS NOT NULL`,
  );
  return rows
    .map((row) => ({ id: row.id, config: fromJson(row.config, null), lastSentAt: row.lastSentAt ?? null }))
    .filter((row) => row.config != null);
};

/**
 * Take the sending of one scheduled digest, before it is sent.
 *
 * Claimed first rather than recorded afterwards, so a restart in the middle of a send costs at worst
 * one digest and never sends one twice.
 *
 * @param {string} jobId
 * @param {number} slot The scheduled time of the digest.
 * @param {number} now
 * @returns {Promise<boolean>} False when it was already sent.
 */
export const claimDigest = async (jobId, slot, now) => {
  const result = await db.execute(
    `UPDATE jobs SET digest_last_sent_at = @now
     WHERE id = @jobId AND (digest_last_sent_at IS NULL OR digest_last_sent_at < @slot)`,
    { jobId, slot, now },
  );
  return result.changes === 1;
};

/**
 * Give a claim back, so that the next tick tries again.
 *
 * @param {string} jobId
 * @param {number} claimedAt The `now` the claim was made with.
 * @param {number|null} previous What stood there before.
 * @returns {Promise<void>}
 */
export const releaseDigest = async (jobId, claimedAt, previous) => {
  await db.execute(
    `UPDATE jobs SET digest_last_sent_at = @previous WHERE id = @jobId AND digest_last_sent_at = @claimedAt`,
    { jobId, claimedAt, previous },
  );
};

/**
 * @typedef {Object} DigestRow
 * @property {string} id
 * @property {string|null} title
 * @property {string|null} link
 * @property {string|null} address
 * @property {string|null} image_url
 * @property {number|null} price
 * @property {number|null} previous_price
 * @property {number|null} price_changed_at
 * @property {number|null} price_per_sqm
 * @property {string} currency
 * @property {number|null} size
 * @property {number|null} rooms
 * @property {number} created_at
 * @property {number|null} is_active
 * @property {number|null} inactive_since
 * @property {number} isWatched 1 when the job's owner has it on the watch list.
 */

/**
 * Every listing of a job the user has not removed, online or not.
 *
 * @param {string} jobId
 * @returns {Promise<DigestRow[]>}
 */
export const getDigestRows = async (jobId) =>
  await db.query(
    `SELECT l.id, l.title, l.link, l.address, l.image_url, l.price, l.previous_price, l.price_changed_at,
            l.price_per_sqm, l.currency, l.size, l.rooms, l.created_at, l.is_active, l.inactive_since,
            CASE WHEN EXISTS (SELECT 1 FROM watch_list wl WHERE wl.listing_id = l.id AND wl.user_id = j.user_id)
                 THEN 1 ELSE 0 END AS "isWatched"
     FROM listings l
     JOIN jobs j ON j.id = l.job_id
     WHERE l.job_id = @jobId AND l.manually_deleted = 0`,
    { jobId },
  );

/**
 * The price readings of a job's listings up to a moment, oldest first, by listing.
 *
 * @param {string} jobId
 * @param {number} until
 * @returns {Promise<Map<string, Array<{price: number, observedAt: number}>>>}
 */
export const getDigestPriceHistory = async (jobId, until) => {
  const rows = await db.query(
    `SELECT h.listing_id AS "listingId", h.price, h.observed_at AS "observedAt"
     FROM listing_price_history h
     JOIN listings l ON l.id = h.listing_id
     WHERE l.job_id = @jobId AND l.manually_deleted = 0 AND h.observed_at < @until
     ORDER BY h.observed_at`,
    { jobId, until },
  );
  const byListing = new Map();
  for (const { listingId, price, observedAt } of rows) {
    if (!byListing.has(listingId)) byListing.set(listingId, []);
    byListing.get(listingId).push({ price, observedAt });
  }
  return byListing;
};
