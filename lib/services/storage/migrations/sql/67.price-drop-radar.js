/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * The price-drop radar.
 *
 * - `jobs.radar_config`: which price drops the job wants to hear about, as JSON (see
 *   `lib/utils/radarConfig.js`). NULL is every existing job, which keeps hearing about every change.
 * - `listing_market_return`: one row each time a home that was gone is advertised again. The listing
 *   it hangs on is the one now online. `previous_listing_id` names the older listing when the home
 *   came back as a new advert; it is no foreign key, because the retention purge may delete that
 *   listing while the event is still worth telling.
 *
 * @param {{ execute: (sql: string, params?: unknown) => Promise<unknown> }} tx
 * @returns {Promise<void>}
 */
export async function up(tx) {
  await tx.execute(`ALTER TABLE jobs ADD COLUMN radar_config TEXT`);
  await tx.execute(`CREATE TABLE listing_market_return
  (
    id                  TEXT PRIMARY KEY,
    listing_id          TEXT   NOT NULL REFERENCES listings (id) ON DELETE CASCADE,
    previous_listing_id TEXT,
    returned_at         BIGINT NOT NULL,
    offline_since       BIGINT NOT NULL,
    old_price           DOUBLE PRECISION,
    new_price           DOUBLE PRECISION
  )`);
  await tx.execute(`CREATE INDEX idx_listing_market_return_listing ON listing_market_return (listing_id, returned_at)`);
}
