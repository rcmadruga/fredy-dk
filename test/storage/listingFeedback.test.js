/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { createTestDb } from '../helpers/testDb.js';

describe('listing feedback', () => {
  let storage;

  beforeAll(async () => {
    const db = await createTestDb();
    for (const id of ['u1', 'u2']) {
      await db.execute(`INSERT INTO users (id, username, password, is_admin) VALUES (?, ?, 'x', 0)`, [id, id]);
    }
    storage = await import('../../lib/services/storage/listingFeedbackStorage.js');
  });

  it('keeps one row per user and listing, without needing the listing', async () => {
    const row = {
      listingId: 'a',
      userId: 'u1',
      thumb: null,
      reasons: [],
      label: 1,
      weight: 0.7,
      dealType: 'rent',
      features: { 'home.size': 1 },
    };
    await storage.saveFeedback(row);
    await storage.saveFeedback({ ...row, thumb: -1, label: 0, weight: 1, reasons: ['price'] });
    await storage.saveFeedback({ ...row, userId: 'u2', thumb: 1, weight: 1 });
    const { userId, ...stored } = { ...row, thumb: -1, label: 0, weight: 1, reasons: ['price'] };
    expect(await storage.getAllFeedback(userId)).toEqual([stored]);
    expect((await storage.getFeedback('a', 'u2')).thumb).toBe(1);
    expect((await storage.getFeedbackUserIds('a')).sort()).toEqual(['u1', 'u2']);
    expect(await storage.getListingSignals('a', 'u1')).toBeNull();
    expect(await storage.getUnrecordedLikedIds('u1', 10)).toEqual([]);
    await storage.deleteFeedback('a', 'u1');
    expect(await storage.getFeedback('a', 'u1')).toBeNull();
    expect(await storage.getFeedback('a', 'u2')).not.toBeNull();
  });
});
