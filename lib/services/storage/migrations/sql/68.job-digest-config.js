/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * The weekly digest of a job.
 *
 * - `digest_config`: when it goes out and where to, as JSON. NULL means the job has no digest, which
 *   is what every existing job gets. Shape: see `DigestConfig` in `lib/utils/digest.js`.
 * - `digest_last_sent_at`: when the scheduled digest last went out, so that neither a restart nor a
 *   second tick in the same hour sends it twice.
 *
 * The number leaves room for 67, which the price-drop radar takes.
 *
 * @param {{ execute: (sql: string, params?: unknown) => Promise<unknown> }} tx
 * @returns {Promise<void>}
 */
export async function up(tx) {
  await tx.execute(`ALTER TABLE jobs ADD COLUMN digest_config TEXT`);
  await tx.execute(`ALTER TABLE jobs ADD COLUMN digest_last_sent_at BIGINT`);
}
