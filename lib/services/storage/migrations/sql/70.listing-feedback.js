/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * What each user thought of a listing, for their "fits you" score.
 *
 * One row per user and listing that carries a signal. The row keeps its own copy of what the listing
 * looked like (`features`) and has no foreign key to the listing on purpose: listings are removed by retention and by
 * hard deletes, and what was learned from them has to outlive them.
 *
 * 67 and 68 are taken by features still in review.
 *
 * @param {{ exec: (sql: string) => Promise<unknown> }} tx
 * @returns {Promise<void>}
 */
export async function up(tx) {
  await tx.execute(`
    CREATE TABLE IF NOT EXISTS listing_feedback (
      listing_id TEXT NOT NULL,
      user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      thumb      BIGINT,
      reasons    TEXT,
      label      BIGINT NOT NULL,
      weight     DOUBLE PRECISION NOT NULL,
      deal_type  TEXT NOT NULL,
      features   TEXT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (listing_id, user_id)
    )
  `);
}
