/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, expect, it } from 'vitest';
import { up } from '../../lib/services/storage/migrations/sql/66.listing-currency-denmark.js';
import { getProviderIdsForCurrency } from '../../lib/services/providers/providerCurrency.js';
import { addJobs, createTestDb } from '../helpers/testDb.js';

describe('migration 66 - Danish listings are priced in kroner', () => {
  it('corrects the Danish rows only, and changes nothing on a second run', async () => {
    const db = await createTestDb();
    await addJobs('j1');
    const danish = await getProviderIdsForCurrency('DKK');
    expect(danish.length).toBeGreaterThan(0);
    for (const [provider, currency] of [...danish.map((id) => [id, 'EUR']), ['immoscout', 'EUR'], ['flatfox', 'CHF']]) {
      await db.execute('INSERT INTO listings (id, hash, job_id, provider, currency) VALUES (?, ?, ?, ?, ?)', [
        provider,
        provider,
        'j1',
        provider,
        currency,
      ]);
    }

    await up(db);
    await up(db);

    const rows = await db.query('SELECT provider, currency FROM listings');
    expect(Object.fromEntries(rows.map((row) => [row.provider, row.currency]))).toEqual({
      ...Object.fromEntries(danish.map((id) => [id, 'DKK'])),
      immoscout: 'EUR',
      flatfox: 'CHF',
    });
  });
});
