/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockFredy, sseEvents } from './utils.js';
import * as mockStore from './mocks/mockStore.js';
import { get as lastNotification, reset as resetNotifications } from './mocks/mockNotification.js';

const SQUARE = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [12, 55],
            [12.1, 55],
            [12.1, 55.1],
            [12, 55.1],
            [12, 55],
          ],
        ],
      },
    },
  ],
};

/** Run the pipeline over some listings and return what was stored and whether anything was sent. */
async function run(listings, job) {
  const Fredy = await mockFredy();
  const providerId = `margin-${Math.random()}`;
  const similarity = { checkAndAddEntry: vi.fn(() => false) };
  const fredy = new Fredy(
    {
      url: 'http://example.com',
      getListings: () =>
        Promise.resolve(
          listings.map((listing) => ({
            title: listing.id,
            address: 'Somewhere',
            link: `http://example.com/${listing.id}`,
            ...listing,
          })),
        ),
      normalize: (listing) => listing,
      filter: () => true,
      crawlFields: { id: 'id', title: 'title', address: 'address', price: 'price' },
      requiredFieldNames: ['id', 'title', 'address', 'price'],
    },
    { id: 'margin-job', notificationAdapter: [], specFilter: null, spatialFilter: null, ...job },
    providerId,
    similarity,
    undefined,
  );
  await fredy.execute().catch(() => {});
  const stored = mockStore.getKnownListingHashesForJobAndProvider('margin-job', providerId);
  return {
    stored: Object.fromEntries(stored.map((listing) => [listing.id, listing.outsideFilter ?? null])),
    notified: (lastNotification().payload ?? []).map((listing) => listing.id),
    similarity,
  };
}

describe('the exploration margin in the pipeline', () => {
  afterEach(() => {
    resetNotifications();
    mockStore.resetListings();
    mockStore.setGeocodeResult(null);
    sseEvents.length = 0;
  });

  const specFilter = { maxPrice: 1000, minSize: 50, minRooms: 2 };
  const listings = [
    { id: 'in', price: 900, size: 60, rooms: 2 },
    { id: 'near', price: 1100, size: 60, rooms: 2 },
    { id: 'far', price: 1300, size: 60, rooms: 2 },
    { id: 'few-rooms', price: 900, size: 60, rooms: 1 },
  ];

  it('drops everything outside the limits without one', async () => {
    const { stored } = await run(listings, { specFilter });
    expect(stored).toEqual({ in: null });
  });

  it('stores what misses a limit by no more than the margin, marked, and tells nobody', async () => {
    const { stored, notified, similarity } = await run(listings, { specFilter, exploreMargin: { price: 0.15 } });
    expect(stored).toEqual({ in: null, near: [{ limit: 'maxPrice', bound: 1000, value: 1100, by: 0.1 }] });
    expect(notified).toEqual(['in']);
    expect(similarity.checkAndAddEntry).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(sseEvents)).not.toContain('near');
  });

  it('sends nothing at all when only marked listings were found', async () => {
    const { stored, notified } = await run([listings[1]], { specFilter, exploreMargin: { price: 0.15 } });
    expect(Object.keys(stored)).toEqual(['near']);
    expect(notified).toEqual([]);
    expect(sseEvents).toEqual([]);
  });

  it('keeps a listing just outside the drawn area', async () => {
    // 0.02 degrees of latitude is a good two kilometres.
    mockStore.setGeocodeResult({ lat: 55.12, lng: 12.05 });
    const job = { spatialFilter: SQUARE, exploreMargin: { areaKm: 3 } };
    const near = await run([listings[0]], job);
    expect(near.stored.in).toEqual([{ limit: 'area', bound: null, value: 2.2, by: expect.any(Number) }]);
    expect(near.notified).toEqual([]);

    const strict = await run([listings[0]], { ...job, exploreMargin: { areaKm: 1 } });
    expect(strict.stored.in).toBeNull();
    expect(strict.notified).toEqual([]);
  });
});
