/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import db from './db.js';
import { fromJson, toJson } from '../../utils.js';

/**
 * The `listing_feedback` table (migration 70). Shared by everyone on the installation: a household
 * has one taste, whichever of them clicked.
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

/** @returns {Promise<Object[]>} Every row. A household produces hundreds, not millions. */
export async function getAllFeedback() {
  return (await db.query('SELECT * FROM listing_feedback ORDER BY updated_at, listing_id')).map(parse);
}

/**
 * @param {string} listingId
 * @returns {Promise<Object|null>}
 */
export async function getFeedback(listingId) {
  const row = await db.get('SELECT * FROM listing_feedback WHERE listing_id = @listingId', { listingId });
  return row == null ? null : parse(row);
}

/** Insert or replace the row of one listing. */
export async function saveFeedback({ listingId, thumb, reasons, label, weight, dealType, features }) {
  await db.execute(
    `INSERT INTO listing_feedback (listing_id, thumb, reasons, label, weight, deal_type, features, updated_at)
     VALUES (@listingId, @thumb, @reasons, @label, @weight, @dealType, @features, @updatedAt)
     ON CONFLICT (listing_id) DO UPDATE SET thumb = excluded.thumb, reasons = excluded.reasons,
       label = excluded.label, weight = excluded.weight, deal_type = excluded.deal_type,
       features = excluded.features, updated_at = excluded.updated_at`,
    {
      listingId,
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

/** @param {string} listingId */
export async function deleteFeedback(listingId) {
  await db.execute('DELETE FROM listing_feedback WHERE listing_id = @listingId', { listingId });
}

/**
 * The state of a listing that says what somebody thought of it.
 *
 * @param {string} listingId
 * @returns {Promise<{status: string|null, hidden: boolean, watched: boolean, active: boolean}|null>}
 */
export async function getListingSignals(listingId) {
  const row = await db.get(
    `SELECT status, manually_deleted, hidden_as_duplicate, is_active,
            EXISTS (SELECT 1 FROM watch_list w WHERE w.listing_id = listings.id) AS watched
       FROM listings WHERE id = @listingId`,
    { listingId },
  );
  if (row == null) return null;
  return {
    status: fromJson(row.status, null)?.status ?? null,
    hidden: Number(row.manually_deleted) === 1 && Number(row.hidden_as_duplicate) !== 1,
    watched: Boolean(row.watched),
    active: row.is_active == null || Number(row.is_active) !== 0,
  };
}

/**
 * Listings somebody watched or gave a status that have no row yet: the history from before the
 * table existed. Hidden listings are deliberately not read back, since bulk deletes and automatic
 * filters hide listings too and nothing stored tells them apart from a dislike.
 *
 * @param {number} limit
 * @returns {Promise<string[]>}
 */
export async function getUnrecordedLikedIds(limit) {
  const rows = await db.query(
    `SELECT id FROM listings
      WHERE (status IS NOT NULL OR id IN (SELECT listing_id FROM watch_list))
        AND id NOT IN (SELECT listing_id FROM listing_feedback)
        AND manually_deleted = 0
      LIMIT @limit`,
    { limit },
  );
  return rows.map((row) => row.id);
}
