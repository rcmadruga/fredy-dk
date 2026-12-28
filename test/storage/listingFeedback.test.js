/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb } from '../helpers/testDb.js';

describe('listing feedback', () => {
  let storage;

  beforeAll(async () => {
    await createTestDb();
    storage = await import('../../lib/services/storage/listingFeedbackStorage.js');
  });

  it('keeps one row per listing, without needing the listing', async () => {
    const row = {
      listingId: 'a',
      thumb: null,
      reasons: [],
      label: 1,
      weight: 0.7,
      dealType: 'rent',
      features: { 'home.size': 1 },
    };
    await storage.saveFeedback(row);
    await storage.saveFeedback({ ...row, thumb: -1, label: 0, weight: 1, reasons: ['price'] });
    expect(await storage.getAllFeedback()).toEqual([{ ...row, thumb: -1, label: 0, weight: 1, reasons: ['price'] }]);
    expect(await storage.getListingSignals('a')).toBeNull();
    expect(await storage.getUnrecordedLikedIds(10)).toEqual([]);
    await storage.deleteFeedback('a');
    expect(await storage.getFeedback('a')).toBeNull();
  });
});
