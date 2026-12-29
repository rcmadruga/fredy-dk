/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * The shape of a job's price-drop radar, as the form needs to know it.
 *
 * A copy of what `lib/utils/radarConfig.js` accepts, because the frontend may not reach into server
 * code. The server normalises again on the way in, and `test/ui/radarConfig.test.js` holds the two
 * against each other.
 */

/** What switching the radar on starts from: the drops of watched listings, and homes coming back. */
export const DEFAULT_RADAR = Object.freeze({ watched: true, minScore: null, minDropPct: null, backOnMarket: true });

/** Bounds of the two numbers. */
export const RADAR_BOUNDS = Object.freeze({
  minScore: { min: 1, max: 100 },
  minDropPct: { min: 0, max: 50 },
});

/**
 * What a typed number means once it leaves its field.
 *
 * @param {'minScore'|'minDropPct'} key
 * @param {unknown} value
 * @returns {number|null} Null for an empty or unusable field, which reads as "not set".
 */
function toRadarNumber(key, value) {
  if (value == null || value === '' || typeof value === 'boolean') return null;
  const number = Number(value);
  const { min, max } = RADAR_BOUNDS[key];
  return Number.isFinite(number) && number >= min && number <= max ? number : null;
}

/**
 * The radar a form holds after one of its fields changed.
 *
 * @param {Object} current
 * @param {{watched?: boolean, minScore?: unknown, minDropPct?: unknown, backOnMarket?: boolean}} change
 * @returns {{watched: boolean, minScore: number|null, minDropPct: number|null, backOnMarket: boolean}}
 */
export function withRadarChange(current, change) {
  const merged = { ...current, ...change };
  return {
    watched: merged.watched === true,
    minScore: toRadarNumber('minScore', merged.minScore),
    minDropPct: toRadarNumber('minDropPct', merged.minDropPct),
    backOnMarket: merged.backOnMarket === true,
  };
}

/**
 * Whether the radar covers every listing, because neither the watch list nor a score narrows it.
 *
 * @param {Object|null} radar
 * @returns {boolean}
 */
export const coversEveryListing = (radar) => radar != null && !radar.watched && radar.minScore == null;
