/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, expect, it } from 'vitest';
import { up } from '../../lib/services/storage/migrations/sql/69.boligsiden-links.js';
import { addJobs, createTestDb, forEachDialect } from '../helpers/testDb.js';

forEachDialect((dialect) => {
  describe(`migration 69 - Boligsiden links lead to the page of the home (${dialect})`, () => {
    it('adds the missing part once, and leaves every other link alone', async () => {
      const db = await createTestDb({ dialect });
      await addJobs('j1');
      const rows = {
        broken: ['boligsiden', 'https://www.boligsiden.dk/nyborgvej-18-0-tv-5000-odense-c'],
        right: ['boligsiden', 'https://www.boligsiden.dk/adresse/nyborgvej-20-5000-odense-c'],
        agent: ['boligsiden', 'https://www.edc.dk/sag/?sagsnr=50007074'],
        other: ['lejebolig', 'https://www.boligsiden.dk/x'],
        none: ['boligsiden', null],
      };
      for (const [id, [provider, link]] of Object.entries(rows)) {
        await db.execute(
          "INSERT INTO listings (id, hash, job_id, provider, link, currency) VALUES (?, ?, 'j1', ?, ?, 'DKK')",
          [id, id, provider, link],
        );
      }

      await up(db);
      await up(db);

      const stored = await db.query('SELECT id, link FROM listings');
      expect(Object.fromEntries(stored.map((row) => [row.id, row.link]))).toEqual({
        ...Object.fromEntries(Object.entries(rows).map(([id, [, link]]) => [id, link])),
        broken: 'https://www.boligsiden.dk/adresse/nyborgvej-18-0-tv-5000-odense-c',
      });
    });
  });
});
