/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { jobFields, mockFredy } from './utils.js';
import { get as getLastNotification, reset as resetNotifications } from './mocks/mockNotification.js';

vi.mock('../lib/services/listings/travelTimeSweeper.js', () => ({ updateTravelTimesForListings: async () => {} }));

/** Run a job that finds one listing. Answers the ids stored and the ids notified about. */
async function run(providerId) {
  const Fredy = await mockFredy();
  const listing = { id: 'a', title: 'a', address: 'somewhere', price: '1', link: 'http://example.com/a' };
  const found = await new Fredy(
    {
      url: 'http://example.com',
      getListings: () => Promise.resolve([listing]),
      normalize: (l) => l,
      filter: () => true,
      crawlFields: { id: 'id', title: 'title', address: 'address', price: 'price' },
      requiredFieldNames: ['id', 'title', 'address', 'price'],
    },
    { id: `job-${providerId}`, notificationAdapter: null, specFilter: null, spatialFilter: null },
    providerId,
    { checkAndAddEntry: () => false },
    undefined,
  ).execute();
  return { found: found.length, notified: getLastNotification()?.payload?.length ?? 0 };
}

describe('a job with a weekly digest', () => {
  beforeEach(resetNotifications);

  it('still notifies about each listing while instant notifications are on', async () => {
    jobFields.digestConfig = { instant: true };
    expect(await run('digest-instant')).toEqual({ found: 1, notified: 1 });
  });

  it('keeps the listing and stays silent when they are off', async () => {
    jobFields.digestConfig = { instant: false };
    expect(await run('digest-only')).toEqual({ found: 1, notified: 0 });
  });
});
