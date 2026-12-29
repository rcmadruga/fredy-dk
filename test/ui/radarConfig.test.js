/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, expect, it } from 'vitest';
import { normalizeRadarConfig } from '../../lib/utils/radarConfig.js';
import {
  coversEveryListing,
  DEFAULT_RADAR,
  RADAR_BOUNDS,
  withRadarChange,
} from '../../ui/src/services/jobs/radarConfig.js';

describe('radar config', () => {
  it.each([null, undefined, 'on', 5])('reads %s as no radar', (raw) => {
    expect(normalizeRadarConfig(raw)).toBeNull();
  });

  it('keeps what is usable and drops the rest', () => {
    expect(normalizeRadarConfig({ minScore: 70, minDropPct: 0, backOnMarket: true, extra: 1 })).toEqual({
      watched: false,
      minScore: 70,
      minDropPct: 0,
      backOnMarket: true,
    });
    expect(normalizeRadarConfig({ minScore: 0, minDropPct: 51 })).toMatchObject({ minScore: null, minDropPct: null });
    expect(normalizeRadarConfig({ minScore: 101, minDropPct: -1 })).toMatchObject({ minScore: null, minDropPct: null });
  });

  // The form carries its own copy of the rules, and what it accepts must be what the server stores.
  it('means the same in the form and on the server', () => {
    expect(normalizeRadarConfig(DEFAULT_RADAR)).toEqual(DEFAULT_RADAR);
    for (const [key, { min, max }] of Object.entries(RADAR_BOUNDS)) {
      for (const value of [min, max, null]) {
        const form = withRadarChange(DEFAULT_RADAR, { [key]: value });
        expect(form[key], `${key} ${value}`).toBe(value);
        expect(normalizeRadarConfig(form), `${key} ${value}`).toEqual(form);
      }
      for (const value of [min - 1, max + 1]) {
        expect(normalizeRadarConfig({ ...DEFAULT_RADAR, [key]: value })[key], `${key} ${value}`).toBeNull();
      }
    }
  });

  it('knows when nothing narrows it', () => {
    expect(coversEveryListing(DEFAULT_RADAR)).toBe(false);
    expect(coversEveryListing(withRadarChange(DEFAULT_RADAR, { watched: false }))).toBe(true);
    expect(coversEveryListing(withRadarChange(DEFAULT_RADAR, { watched: false, minScore: 60 }))).toBe(false);
  });
});
