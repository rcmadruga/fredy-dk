/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * Which price changes a job wants to hear about: the price-drop radar.
 *
 * Without a radar a job is told about every recorded change, up or down, of every listing it found.
 * With one it hears about price drops only, and only about the ones it asked for. A job without a
 * config behaves exactly as before.
 */

/** The largest drop that can be asked for, in percent. The same bound as a job's price change threshold. */
const MAX_DROP_PERCENT = 50;

/** The score runs from 0 to 100; a minimum of 0 would let everything through and means "not set". */
const MAX_SCORE = 100;

/**
 * @typedef {Object} RadarConfig
 * @property {boolean} watched Report drops of listings on the job owner's watch list.
 * @property {number|null} minScore Report drops of listings that score at least this, 1 to 100. Null
 *   leaves the score out of it. With neither `watched` nor `minScore` every listing counts; with
 *   both, either one is enough.
 * @property {number|null} minDropPct The smallest drop to report, in percent. 0 is every drop; null
 *   falls back to the job's price change threshold and then to the instance's.
 * @property {boolean} backOnMarket Report homes that were gone and are advertised again.
 */

/**
 * @param {unknown} value
 * @param {number} min
 * @param {number} max
 * @returns {number|null} The number when it lies within the bounds, otherwise null.
 */
function numberWithin(value, min, max) {
  if (value == null || value === '' || typeof value === 'boolean') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? number : null;
}

/**
 * A job's radar config, reduced to something safe to act on.
 *
 * @param {unknown} raw As stored on the job, or as posted by a client.
 * @returns {RadarConfig|null} Null when there is no radar.
 */
export function normalizeRadarConfig(raw) {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return {
    watched: raw.watched === true,
    minScore: numberWithin(raw.minScore, 1, MAX_SCORE),
    minDropPct: numberWithin(raw.minDropPct, 0, MAX_DROP_PERCENT),
    backOnMarket: raw.backOnMarket === true,
  };
}
