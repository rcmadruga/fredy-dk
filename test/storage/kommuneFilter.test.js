/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, it, expect } from 'vitest';
import { kommuneOfAddress } from '../../lib/services/geo/kommuneOfAddress.js';

describe('kommuneOfAddress', () => {
  it('takes the kommune of the postcode, not the postal town', () => {
    expect(kommuneOfAddress('Østerbrogade 1, 2100 København Ø')).toBe('København');
    expect(kommuneOfAddress('Bakkegade 23, 3400 Hillerød')).toBe('Hillerød');
    expect(kommuneOfAddress('Algade 1, 2800 Kongens Lyngby')).toBe('Lyngby-Taarbæk');
  });

  it('is not fooled by a street named after another town', () => {
    expect(kommuneOfAddress('Roskilde Landevej 5, 2600 Glostrup')).not.toBe('Roskilde');
  });

  it('answers null without a postcode', () => {
    expect(kommuneOfAddress('Hillerød')).toBeNull();
    expect(kommuneOfAddress(null)).toBeNull();
  });
});
