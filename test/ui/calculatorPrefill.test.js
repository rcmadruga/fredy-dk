/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, expect, it } from 'vitest';
import { marketFromSearch } from '../../ui/src/services/finance/calculatorPrefill.js';

describe('marketFromSearch', () => {
  it.each([
    ['dealType=buy&market=dk&price=2500000', 'dk'],
    ['dealType=buy&market=de&price=350000', 'de'],
    // A Dutch or German home leaves the Danish model, whatever was saved last.
    ['dealType=buy&price=400000&rules=nl', 'de'],
    ['dealType=buy&price=400000&rules=de', 'de'],
    // Nothing said: the saved market stays.
    ['', null],
    ['market=se', null],
    ['rules=nonsense', null],
  ])('reads %s as %s', (query, expected) => {
    expect(marketFromSearch(new URLSearchParams(query))).toBe(expected);
  });
});
