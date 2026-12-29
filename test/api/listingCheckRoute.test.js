/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import Fastify from 'fastify';

vi.mock('../../lib/services/storage/listingsStorage.js', () => ({
  userCanAccessListing: vi.fn(() => true),
  filterListingIdsForUser: vi.fn((ids) => ids),
  reactivateListings: vi.fn(),
  restoreListingsById: vi.fn(),
  getListingById: vi.fn(),
  setListingAddress: vi.fn(),
  queryListings: vi.fn(),
  getListingsForMap: vi.fn(),
  getPriceHistory: vi.fn(),
  setListingNotes: vi.fn(),
  setListingStatus: vi.fn(),
  deleteListingsByJobId: vi.fn(),
  deleteListingsById: vi.fn(),
}));
vi.mock('../../lib/services/storage/watchListStorage.js', () => ({ toggleWatch: vi.fn(), ensureWatch: vi.fn() }));
vi.mock('../../lib/services/storage/jobStorage.js', () => ({
  getJob: vi.fn(() => ({ id: 'job-1', userId: 'user-1' })),
}));
vi.mock('../../lib/services/storage/settingsStorage.js', () => ({
  getSettings: vi.fn(async () => ({ demoMode: false })),
  getUserSettings: vi.fn(() => ({})),
}));
vi.mock('../../lib/services/geocoding/distanceService.js', () => ({ updateDistancesForListing: vi.fn() }));
vi.mock('../../lib/services/listings/listingActiveService.js', () => ({ checkListingNow: vi.fn(async () => 'gone') }));
vi.mock('../../lib/services/tracking/Tracker.js', () => ({ trackPoi: vi.fn() }));
vi.mock('../../lib/services/logger.js', () => ({ default: { error: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('../../lib/api/security.js', () => ({ isAdmin: vi.fn(() => false) }));

import * as listingStorage from '../../lib/services/storage/listingsStorage.js';
import { getSettings } from '../../lib/services/storage/settingsStorage.js';
import { isAdmin } from '../../lib/api/security.js';
import { checkListingNow } from '../../lib/services/listings/listingActiveService.js';
import listingsPlugin from '../../lib/api/routes/listingsRouter.js';

async function buildApp() {
  const app = Fastify();
  app.addHook('onRequest', async (request) => {
    request.session = { currentUser: 'user-1' };
    request.currentUser = { id: 'user-1' };
  });
  await app.register(listingsPlugin);
  await app.ready();
  return app;
}

const check = async () => (await buildApp()).inject({ method: 'POST', url: '/l1/check', payload: {} });

beforeEach(() => {
  vi.clearAllMocks();
  isAdmin.mockReturnValue(false);
  getSettings.mockResolvedValue({ demoMode: false });
  listingStorage.userCanAccessListing.mockReturnValue(true);
  listingStorage.getListingById.mockResolvedValue({ id: 'l1' });
});

describe('POST /:listingId/check', () => {
  it('checks the listing and says what came out', async () => {
    const response = await check();
    expect(response.json()).toEqual({ status: 'gone' });
    expect(checkListingNow).toHaveBeenCalledWith({ id: 'l1' });
  });

  it.each([
    ['somebody else’s listing', () => listingStorage.userCanAccessListing.mockReturnValue(false), 403],
    ['a demo instance', () => getSettings.mockResolvedValue({ demoMode: true }), 403],
    ['a listing that is not there', () => listingStorage.getListingById.mockResolvedValue(null), 404],
  ])('refuses %s', async (_, arrange, code) => {
    arrange();
    expect((await check()).statusCode).toBe(code);
    expect(checkListingNow).not.toHaveBeenCalled();
  });
});
