/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

const SITE = 'https://www.boligsiden.dk/';
const HOME_PAGE = `${SITE}adresse/`;

/**
 * Boligsiden links stored without the `/adresse/` part lead to no page.
 *
 * The API stopped naming the agent's own page, and the link built in its place missed that part. The
 * search finds a stored home again by its hash and leaves the row as it is, so the link has to be
 * corrected here. Links to an agent's page are on another host and stay.
 *
 * Safe to repeat: a link that already has the part is left alone.
 *
 * 67 and 68 are taken by features still in review.
 *
 * @param {{ execute: (sql: string, params?: unknown) => Promise<unknown> }} tx
 * @returns {Promise<void>}
 */
export async function up(tx) {
  await tx.execute(
    `UPDATE listings SET link = REPLACE(link, '${SITE}', '${HOME_PAGE}')
      WHERE provider = 'boligsiden' AND link LIKE '${SITE}_%' AND link NOT LIKE '${HOME_PAGE}%'`,
  );
}
