/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, it, expect } from 'vitest';
import { cityOfAddress } from '../../lib/services/geo/cityOfAddress.js';

describe('cityOfAddress', () => {
  it('reads the postal town from the postcode and drops the district', () => {
    expect(cityOfAddress('Bakkegade 23, 3400 Hillerød')).toBe('Hillerød');
    expect(cityOfAddress('Østerbrogade 1, 2100 København Ø')).toBe('København');
    expect(cityOfAddress('Falkoner Allé 1, 2000 Frederiksberg')).toBe('Frederiksberg');
  });

  it('keeps the letter that tells the Nykøbings apart', () => {
    expect(cityOfAddress('Algade 1, 4800 Nykøbing F')).toBe('Nykøbing F');
  });

  it('is not fooled by a street named after another town', () => {
    expect(cityOfAddress('Roskilde Landevej 5, 2600 Glostrup')).toBe('Glostrup');
  });

  it('answers null without a postcode', () => {
    expect(cityOfAddress('Hillerød')).toBeNull();
    expect(cityOfAddress(null)).toBeNull();
  });
});
