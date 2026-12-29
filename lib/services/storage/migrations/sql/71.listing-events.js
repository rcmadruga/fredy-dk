/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * `listing_events`: each time a listing went offline or came back, for its history timeline.
 *
 * `listings.inactive_since` only holds the current absence and is cleared when the listing returns.
 * Listings that are offline right now get their event from it; earlier absences were never stored.
 *
 * 68 is taken by a feature still in review.
 *
 * @param {{ execute: (sql: string, params?: unknown) => Promise<unknown> }} tx
 * @returns {Promise<void>}
 */
export async function up(tx) {
  await tx.execute(`CREATE TABLE listing_events
  (
    listing_id TEXT   NOT NULL REFERENCES listings (id) ON DELETE CASCADE,
    type       TEXT   NOT NULL,
    at         BIGINT NOT NULL
  )`);
  await tx.execute(`CREATE INDEX idx_listing_events_listing ON listing_events (listing_id, at)`);
  await tx.execute(`INSERT INTO listing_events (listing_id, type, at)
    SELECT id, 'offline', inactive_since FROM listings WHERE is_active = 0 AND inactive_since IS NOT NULL`);
}
