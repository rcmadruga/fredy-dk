/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, expect, it } from 'vitest';
import { normalizeGetJob, normalizeGetListing } from '../../lib/mcp/mcpNormalizer.js';

const textOf = (result) => (typeof result === 'string' ? result : result.content.map((part) => part.text).join('\n'));
const at = (day) => Date.UTC(2026, 9, day, 12);

describe('the price-drop radar in the MCP answers', () => {
  it('get_listing tells price moves and returns in the order they happened', () => {
    const text = textOf(
      normalizeGetListing({ id: 'l1', title: 'Villa', price: 2700, currency: 'DKK' }, [], {
        priceHistory: [
          { price: 3000, observed_at: at(1) },
          { price: 2700, observed_at: at(20) },
        ],
        marketReturns: [
          { returnedAt: at(10), offlineSince: at(5), oldPrice: 3000, newPrice: 3000, previousListingId: 'old' },
        ],
      }),
    );
    const lines = text.split('\n');
    const start = lines.findIndex((line) => line.includes('Price history'));
    expect(start).toBeGreaterThan(-1);
    expect(lines[start + 1]).toContain('3000');
    expect(lines[start + 2]).toContain('back on the market');
    expect(lines[start + 3]).toMatch(/2700.*-10/);
  });

  it('get_listing says nothing about a price that never moved', () => {
    expect(textOf(normalizeGetListing({ id: 'l1' }, []))).not.toContain('Price history');
  });

  it('get_job describes the radar', () => {
    const radarOf = (radarConfig) =>
      textOf(normalizeGetJob({ id: 'j1', name: 'Job', radarConfig }))
        .split('\n')
        .find((line) => /radar/i.test(line));
    expect(radarOf(null)).toContain('off');
    const on = radarOf({ watched: true, minScore: 70, minDropPct: 3, backOnMarket: true });
    for (const part of ['3 %', 'watched', '70', 'back on the market']) expect(on).toContain(part);
  });
});
