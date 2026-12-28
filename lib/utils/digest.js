/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { getProcessTimeZone, isValidTimeZone } from '../utils.js';

/**
 * When a job's weekly digest goes out. Pure: the job's setting and the clock arithmetic, no storage.
 */

/**
 * @typedef {Object} DigestConfig
 * @property {number} weekday 0 (Sunday) to 6 (Saturday), as `Date#getDay` counts.
 * @property {number} hour 0 to 23, on the wall clock of the instance's time zone.
 * @property {string[]} channelIds The notification channels it goes to. They need not be the job's own.
 * @property {boolean} instant Whether the job still notifies about every listing at once. False leaves
 *   the digest as its only message.
 * @property {number} [scheduledSince] When this weekday and hour were chosen (epoch ms), written by the
 *   server. Without it a digest set up on a Wednesday for Mondays would count last Monday as missed
 *   and go out within the hour.
 */

/**
 * @param {unknown} value
 * @param {number} max
 * @returns {boolean}
 */
const isWholeUpTo = (value, max) => Number.isInteger(value) && value >= 0 && value <= max;

/**
 * Read a digest setting as it arrives from a client.
 *
 * Refuses rather than repairs: a digest quietly moved to another day is one the owner waits for in vain.
 *
 * @param {unknown} raw `null` for "no digest".
 * @returns {{config: DigestConfig|null, error: string|null}} The config without `scheduledSince`, which
 *   is never taken from a client.
 */
export function readDigestConfig(raw) {
  if (raw == null) return { config: null, error: null };
  const refuse = (error) => ({ config: null, error });
  if (typeof raw !== 'object' || Array.isArray(raw)) return refuse('digestConfig must be an object.');
  if (!isWholeUpTo(raw.weekday, 6)) return refuse('digestConfig.weekday must be a whole number from 0 to 6.');
  if (!isWholeUpTo(raw.hour, 23)) return refuse('digestConfig.hour must be a whole number from 0 to 23.');
  if (!Array.isArray(raw.channelIds) || !raw.channelIds.every((id) => typeof id === 'string' && id.length > 0)) {
    return refuse('digestConfig.channelIds must be an array of channel ids.');
  }
  if (raw.channelIds.length === 0) return refuse('The weekly digest needs at least one notification channel.');
  return {
    config: {
      weekday: raw.weekday,
      hour: raw.hour,
      channelIds: [...new Set(raw.channelIds)],
      instant: raw.instant !== false,
    },
    error: null,
  };
}

/**
 * Stamp a config with the moment its schedule was chosen, keeping the stamp of an unchanged schedule.
 *
 * @param {DigestConfig|null} config
 * @param {DigestConfig|null|undefined} previous What the job has stored.
 * @param {number} [now]
 * @returns {DigestConfig|null}
 */
export function stampSchedule(config, previous, now = Date.now()) {
  if (config == null) return null;
  const unchanged = previous != null && previous.weekday === config.weekday && previous.hour === config.hour;
  return { ...config, scheduledSince: unchanged ? (previous.scheduledSince ?? now) : now };
}

/**
 * Whether a job notifies about single listings, or leaves everything to its digest.
 *
 * @param {{digestConfig?: DigestConfig|null}|null|undefined} job
 * @returns {boolean} True for every job without a digest.
 */
export const notifiesInstantly = (job) => job?.digestConfig?.instant !== false;

/**
 * The zone digests are scheduled in: the one the admin set for the working hours, else the server's.
 *
 * @param {{workingHours?: {timeZone?: string|null}}|null|undefined} settings
 * @returns {string}
 */
export function digestTimeZone(settings) {
  const configured = settings?.workingHours?.timeZone;
  return isValidTimeZone(configured) ? configured : getProcessTimeZone();
}

/**
 * The wall clock of a zone at an instant, written as if it were UTC.
 *
 * @param {number} instant
 * @param {string} timeZone
 * @returns {number}
 */
function wallClock(instant, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(instant);
  const read = (type) => Number(parts.find((part) => part.type === type)?.value);
  return Date.UTC(read('year'), read('month') - 1, read('day'), read('hour'), read('minute'), read('second'));
}

/**
 * The instant at which a zone's clock shows a given wall time.
 *
 * Corrected twice, because the offset of the first guess can be the one on the other side of a clock
 * change. A time the clocks skip comes out within an hour of where it would have been.
 *
 * @param {number} wall The wall time, written as if it were UTC.
 * @param {string} timeZone
 * @returns {number}
 */
function instantOf(wall, timeZone) {
  const first = wall - (wallClock(wall, timeZone) - wall);
  return wall - (wallClock(first, timeZone) - first);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The latest scheduled time that has come, and the week that ended with it.
 *
 * The week runs from the scheduled time before it, so consecutive digests neither overlap nor leave a
 * gap, however late one is sent and also across a clock change.
 *
 * @param {{weekday: number, hour: number}} config
 * @param {number} now
 * @param {string} timeZone
 * @returns {{from: number, to: number}} `to` is the scheduled time.
 */
export function latestPeriod({ weekday, hour }, now, timeZone) {
  const today = new Date(wallClock(now, timeZone));
  const midnight = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  let slot = midnight - ((today.getUTCDay() - weekday + 7) % 7) * DAY_MS + hour * 60 * 60 * 1000;
  if (instantOf(slot, timeZone) > now) slot -= 7 * DAY_MS;
  return { from: instantOf(slot - 7 * DAY_MS, timeZone), to: instantOf(slot, timeZone) };
}

/**
 * The period of the digest a job still has to get, or `null` when none is due.
 *
 * @param {DigestConfig} config
 * @param {number|null|undefined} lastSentAt
 * @param {number} now
 * @param {string} timeZone
 * @returns {{from: number, to: number}|null}
 */
export function duePeriod(config, lastSentAt, now, timeZone) {
  const period = latestPeriod(config, now, timeZone);
  return period.to > Math.max(lastSentAt ?? 0, config.scheduledSince ?? 0) ? period : null;
}
