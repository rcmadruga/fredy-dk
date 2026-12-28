/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * How far outside its filters a job looks, as the browser needs to know it.
 *
 * A copy of the bounds in `lib/utils/exploreMargin.js`, because the frontend may not reach into server
 * code. The server bounds the values again on the way in.
 */

/** The largest margin over the price or under the size, in percent. */
export const MAX_MARGIN_PERCENT = 25;

/** The furthest from the drawn area, in kilometres. */
export const MAX_AREA_KM = 5;

/**
 * The margin a form holds after one of its fields changed.
 *
 * @param {Object|null} current
 * @param {'price'|'size'|'areaKm'} key
 * @param {number} value As it is stored: a share, or kilometres. Anything but a number above 0 clears it.
 * @returns {Object|null} `null` once nothing is left, which is a job without a margin.
 */
export function withMarginChange(current, key, value) {
  const { [key]: _previous, ...next } = current ?? {};
  if (value > 0) next[key] = value;
  return Object.keys(next).length === 0 ? null : next;
}
