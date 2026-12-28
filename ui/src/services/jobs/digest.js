/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * The weekly digest in the job form.
 *
 * @typedef {Object} DigestConfig
 * @property {number} weekday 0 (Sunday) to 6 (Saturday).
 * @property {number} hour 0 to 23.
 * @property {string[]} channelIds
 * @property {boolean} instant Whether the job still notifies about every listing at once.
 * @property {number} [scheduledSince] The server's own. Carried along, never set here.
 */

/**
 * What a digest starts as when it is switched on: Sunday morning, through the job's own channels, with
 * the instant notifications left as they were.
 *
 * @param {string[]} jobChannelIds
 * @returns {DigestConfig}
 */
export const defaultDigest = (jobChannelIds) => ({
  weekday: 0,
  hour: 9,
  channelIds: [...jobChannelIds],
  instant: true,
});

/** Monday first, as the calendars of every language Fredy speaks have it. */
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0];

/**
 * @param {string} locale
 * @returns {Array<{value: number, label: string}>}
 */
export function weekdayOptions(locale) {
  const format = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' });
  // 4 January 1970 was a Sunday.
  return WEEKDAYS.map((value) => ({ value, label: format.format(Date.UTC(1970, 0, 4 + value)) }));
}

/**
 * @param {string} locale
 * @returns {Array<{value: number, label: string}>}
 */
export function hourOptions(locale) {
  const format = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
  return Array.from({ length: 24 }, (_, value) => ({ value, label: format.format(Date.UTC(1970, 0, 1, value)) }));
}

/**
 * The digest as it is saved: without the channels that no longer exist, which the form does not show
 * and the server would refuse.
 *
 * @param {DigestConfig|null} digest
 * @param {Array<{id: string}>} channels
 * @returns {DigestConfig|null}
 */
export function digestToSave(digest, channels) {
  if (digest == null) return null;
  return { ...digest, channelIds: digest.channelIds.filter((id) => channels.some((channel) => channel.id === id)) };
}
