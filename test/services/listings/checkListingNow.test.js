/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const storage = vi.hoisted(() => ({
  deactivateListings: vi.fn(),
  getListingsDueForActiveCheck: vi.fn(),
  markListingsChecked: vi.fn(),
  reactivateListings: vi.fn(),
  recordActiveCheckFailures: vi.fn(),
}));
const probes = vi.hoisted(() => ({ plain: vi.fn(), browser: vi.fn() }));
const browser = vi.hoisted(() => ({ launch: vi.fn(async () => ({})), close: vi.fn(async () => {}) }));

vi.mock('../../../lib/services/storage/listingsStorage.js', () => storage);
vi.mock('../../../lib/services/storage/settingsStorage.js', () => ({ getSettings: async () => ({}) }));
vi.mock('../../../lib/services/extractor/puppeteerExtractor.js', () => ({
  launchBrowser: browser.launch,
  closeBrowser: browser.close,
}));
vi.mock('../../../lib/utils.js', () => ({
  getProviders: async () => [
    { metaInformation: { id: 'plain' }, config: { activityProbe: probes.plain } },
    { metaInformation: { id: 'walled' }, config: { browserActivityProbe: probes.browser } },
  ],
  mapLimit: vi.fn(),
}));

import { checkListingNow } from '../../../lib/services/listings/listingActiveService.js';

const listing = (over = {}) => ({ id: 'l1', link: 'https://x.dk/1', provider: 'plain', is_active: 1, ...over });

beforeEach(() => vi.clearAllMocks());

describe('checkListingNow', () => {
  it('marks a gone listing inactive and records the check', async () => {
    probes.plain.mockResolvedValue(0);
    await expect(checkListingNow(listing())).resolves.toBe('gone');
    expect(storage.deactivateListings).toHaveBeenCalledWith(['l1']);
    expect(storage.markListingsChecked).toHaveBeenCalledWith(['l1']);
  });

  it('puts an inactive listing back when it is online, and stays under the scheduled check', async () => {
    probes.plain.mockResolvedValue(1);
    await expect(checkListingNow(listing({ is_active: 0 }))).resolves.toBe('active');
    expect(storage.reactivateListings).toHaveBeenCalledWith(['l1'], { manual: false });
  });

  it.each([-1, 429, -2])('changes nothing without an answer (%s)', async (answer) => {
    probes.plain.mockResolvedValue(answer);
    await expect(checkListingNow(listing())).resolves.toBe('unknown');
    for (const write of Object.values(storage)) expect(write).not.toHaveBeenCalled();
  });

  it('opens a browser for a portal that needs one, and closes it even when the probe throws', async () => {
    probes.browser.mockRejectedValue(new Error('crash'));
    await expect(checkListingNow(listing({ provider: 'walled' }))).resolves.toBe('unknown');
    expect(browser.launch).toHaveBeenCalledTimes(1);
    expect(browser.close).toHaveBeenCalledTimes(1);
  });

  it('has no answer for a provider without a probe', async () => {
    await expect(checkListingNow(listing({ provider: 'gone-provider' }))).resolves.toBe('unknown');
    expect(browser.launch).not.toHaveBeenCalled();
  });
});
