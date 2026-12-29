/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, expect, it } from 'vitest';
import { formatPriceChange } from '../../lib/utils/formatListing.js';
import { countPriceChanges, priceChangeTitle } from '../../lib/notification/priceChangeMessage.js';

const change = (over = {}) => ({
  kind: 'backOnMarket',
  offlineDays: 63,
  listing: { id: 'l1', title: 'Villa', price: 2_450_000, currency: 'DKK' },
  oldPrice: 2_600_000,
  newPrice: 2_450_000,
  changePercent: -5.77,
  direction: 'down',
  ...over,
});

describe('a home back on the market in a notification', () => {
  it.each(['en', 'de', 'da', 'es', 'fr', 'it', 'tr'])('gives the days gone and both prices in %s', (language) => {
    const title = priceChangeTitle(formatPriceChange(change(), language));
    expect(title).toMatch(/63/);
    expect(title).toMatch(/2.600.000.*2.450.000/);
    if (language !== 'en') expect(title).not.toContain('Back on the market');
  });

  it('falls back to English for a language it does not know', () => {
    expect(priceChangeTitle(formatPriceChange(change(), 'xx'))).toContain('Back on the market after 63 days');
  });

  it('names one price when it did not move or was not known, and none when there is none', () => {
    const still = { changePercent: 0, direction: 'same' };
    const same = priceChangeTitle(formatPriceChange(change({ ...still, offlineDays: 1, oldPrice: 2_450_000 })));
    expect(same).toMatch(/^Back on the market after 1 day\b/);
    expect(same.match(/2.450.000/g)).toHaveLength(1);
    const unknown = priceChangeTitle(formatPriceChange(change({ ...still, oldPrice: null })));
    expect(unknown.match(/2.450.000/g)).toHaveLength(1);
    const none = priceChangeTitle(formatPriceChange(change({ ...still, oldPrice: null, newPrice: null })));
    expect(none).toBe('Back on the market after 63 days');
  });

  it('is not counted as a price change', () => {
    const drop = formatPriceChange(change({ kind: undefined }));
    const back = formatPriceChange(change());
    expect(countPriceChanges([drop, drop])).toMatch(/^2 price/);
    expect(countPriceChanges([back])).not.toContain('price');
    expect(countPriceChanges([drop, back])).toMatch(/1 price.*1 .*back on the market/);
  });
});
