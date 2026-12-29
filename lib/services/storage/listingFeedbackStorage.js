/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import db from './db.js';
import { fromJson, toJson } from '../../utils.js';

/**
 * The `listing_feedback` table (migration 70). Every user has their own rows: two people sharing a
 * search need not like the same things.
 */

const parse = (row) => ({
  listingId: row.listing_id,
  thumb: row.thumb == null ? null : Number(row.thumb),
  reasons: fromJson(row.reasons, []),
  label: Number(row.label),
  weight: Number(row.weight),
  dealType: row.deal_type,
  features: fromJson(row.features, {}),
});

/**
 * @param {string} userId
 * @returns {Promise<Object[]>} Every row of the user. A person produces hundreds, not millions.
 */
export async function getAllFeedback(userId) {
  const rows = await db.query(
    'SELECT * FROM listing_feedback WHERE user_id = @userId ORDER BY updated_at, listing_id',
    { userId },
  );
  return rows.map(parse);
}

/**
 * @param {string} listingId
 * @returns {Promise<string[]>} The users with a row for this listing.
 */
export async function getFeedbackUserIds(listingId) {
  const rows = await db.query('SELECT user_id FROM listing_feedback WHERE listing_id = @listingId', { listingId });
  return rows.map((row) => row.user_id);
}

/**
 * @param {string} listingId
 * @param {string} userId
 * @returns {Promise<Object|null>}
 */
export async function getFeedback(listingId, userId) {
  const row = await db.get('SELECT * FROM listing_feedback WHERE listing_id = @listingId AND user_id = @userId', {
    listingId,
    userId,
  });
  return row == null ? null : parse(row);
}

/** Insert or replace one user's row for one listing. */
export async function saveFeedback({ listingId, userId, thumb, reasons, label, weight, dealType, features }) {
  await db.execute(
    `INSERT INTO listing_feedback (listing_id, user_id, thumb, reasons, label, weight, deal_type, features, updated_at)
     VALUES (@listingId, @userId, @thumb, @reasons, @label, @weight, @dealType, @features, @updatedAt)
     ON CONFLICT (listing_id, user_id) DO UPDATE SET thumb = excluded.thumb, reasons = excluded.reasons,
       label = excluded.label, weight = excluded.weight, deal_type = excluded.deal_type,
       features = excluded.features, updated_at = excluded.updated_at`,
    {
      listingId,
      userId,
      thumb,
      reasons: toJson(reasons),
      label,
      weight,
      dealType,
      features: toJson(features),
      updatedAt: Date.now(),
    },
  );
}

/**
 * @param {string} listingId
 * @param {string} userId
 */
export async function deleteFeedback(listingId, userId) {
  await db.execute('DELETE FROM listing_feedback WHERE listing_id = @listingId AND user_id = @userId', {
    listingId,
    userId,
  });
}

/**
 * The state of a listing that says what a user thought of it. A status is one per listing, and
 * setting it puts the listing on that user's watchlist, so it speaks only for users watching it.
 *
 * @param {string} listingId
 * @param {string} userId
 * @returns {Promise<{status: string|null, watched: boolean, active: boolean}|null>}
 */
export async function getListingSignals(listingId, userId) {
  const row = await db.get(
    `SELECT status, is_active,
            EXISTS (SELECT 1 FROM watch_list w WHERE w.listing_id = listings.id AND w.user_id = @userId) AS watched
       FROM listings WHERE id = @listingId`,
    { listingId, userId },
  );
  if (row == null) return null;
  const watched = Boolean(row.watched);
  return {
    status: watched ? (fromJson(row.status, null)?.status ?? null) : null,
    watched,
    active: row.is_active == null || Number(row.is_active) !== 0,
  };
}

/**
 * Listings the user watches that have no row of theirs yet: the history from before the table
 * existed. Hidden listings are deliberately not read back, since bulk deletes and automatic
 * filters hide listings too and nothing stored tells them apart from a dislike.
 *
 * @param {string} userId
 * @param {number} limit
 * @returns {Promise<string[]>}
 */
export async function getUnrecordedLikedIds(userId, limit) {
  const rows = await db.query(
    `SELECT id FROM listings
      WHERE id IN (SELECT listing_id FROM watch_list WHERE user_id = @userId)
        AND id NOT IN (SELECT listing_id FROM listing_feedback WHERE user_id = @userId)
        AND manually_deleted = 0
      LIMIT @limit`,
    { userId, limit },
  );
  return rows.map((row) => row.id);
}
