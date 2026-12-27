/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/** The providers of the Danish fork, which all price in kroner. A fixed list: a migration must not change with the code. */
const DANISH_PROVIDERS = ['boligportal', 'boligsiden', 'danicaejendomme', 'lejebolig'];

/**
 * Danish listings stored before listings had a currency are in kroner, not euros.
 *
 * Migration 55 added the column with EUR as its default and corrected the Swiss rows only, so every
 * Danish row older than it says EUR. The currency of the row now decides which purchase model judges
 * a home and which prices are compared, so such a row would get the German verdict and a € sign.
 *
 * Safe to repeat: a row already in kroner is left alone.
 *
 * @param {{ execute: (sql: string, params?: unknown) => Promise<unknown> }} tx
 * @returns {Promise<void>}
 */
export async function up(tx) {
  await tx.execute(
    `UPDATE listings SET currency = 'DKK'
      WHERE currency = 'EUR' AND provider IN (${DANISH_PROVIDERS.map(() => '?').join(', ')})`,
    DANISH_PROVIDERS,
  );
}
