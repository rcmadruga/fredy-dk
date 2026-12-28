/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * What happened in a job's week, worked out from its listings and price readings. Pure arithmetic: the
 * reading is in `digestStorage.js`, the wording in `digestContent.js`.
 */

/** @import { DigestRow } from '../storage/digestStorage.js' */

/**
 * @typedef {{price: number, observedAt: number}} Reading
 */

/**
 * What a listing cost at the start and at the end of a period.
 *
 * The history holds a row per change, and not always one for the price a listing started with. The
 * first change of such a listing is the only reading there is, and the price before it is then the one
 * the listing itself remembers.
 *
 * @param {DigestRow} row
 * @param {Reading[]} readings Oldest first, none later than `to`.
 * @param {number} from
 * @returns {{start: number|null, end: number|null}} A listing found inside the period starts at its first
 *   known price.
 */
export function priceOver(row, readings, from) {
  if (readings.length === 0) return { start: row.price, end: row.price };
  const end = readings[readings.length - 1].price;
  const before = readings.filter((reading) => reading.observedAt < from);
  if (before.length > 0) return { start: before[before.length - 1].price, end };
  const first = readings[0];
  const isStartingPrice = first.observedAt <= row.created_at;
  if (!isStartingPrice && readings.length === 1 && first.observedAt === row.price_changed_at) {
    return { start: row.previous_price ?? first.price, end };
  }
  return { start: first.price, end };
}

/**
 * Whether a listing was on the market at a moment.
 *
 * @param {DigestRow} row
 * @param {number} at
 * @returns {boolean}
 */
const onMarketAt = (row, at) =>
  row.created_at < at && (row.is_active !== 0 || (row.inactive_since != null && row.inactive_since >= at));

/**
 * @param {number[]} values
 * @returns {number|null}
 */
const mean = (values) => (values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length);

/**
 * The average price per m² of the listings on the market at both ends of the period.
 *
 * Nothing when the job's listings are priced in more than one currency: kroner and euros have no average.
 *
 * @param {Array<{row: DigestRow, start: number|null, end: number|null}>} priced
 * @param {{from: number, to: number}} period
 * @returns {{now: number, before: number|null, currency: string}|null}
 */
function averagePerSqm(priced, { from, to }) {
  const known = priced.filter(({ row }) => row.price_per_sqm > 0 && row.price > 0);
  const currencies = new Set(known.map(({ row }) => row.currency));
  if (currencies.size !== 1) return null;
  // The stored figure belongs to the latest price, so it is scaled to the price of the moment asked for.
  const at = (moment, key) =>
    mean(
      known
        .filter((entry) => onMarketAt(entry.row, moment) && entry[key] > 0)
        .map((entry) => (entry.row.price_per_sqm * entry[key]) / entry.row.price),
    );
  const now = at(to, 'end');
  return now == null ? null : { now, before: at(from, 'start'), currency: [...currencies][0] };
}

/**
 * @typedef {Object} DigestData
 * @property {Array<{row: DigestRow, oldPrice: number, newPrice: number, changePercent: number}>} drops
 *   Biggest first. Only homes still on the market.
 * @property {DigestRow[]} gone Went offline in the period, watched ones first, then the latest.
 * @property {number} activeCount On the market at the end of the period.
 * @property {{now: number, before: number|null, currency: string}|null} averagePerSqm
 */

/**
 * @param {DigestRow[]} rows
 * @param {Map<string, Reading[]>} history
 * @param {{from: number, to: number}} period
 * @param {number} minDropPercent The smallest drop worth a line.
 * @returns {DigestData}
 */
export function digestData(rows, history, period, minDropPercent) {
  const { from, to } = period;
  const priced = rows.map((row) => ({ row, ...priceOver(row, history.get(row.id) ?? [], from) }));

  const drops = priced
    .filter(({ row, start, end }) => onMarketAt(row, to) && start > 0 && end > 0 && end < start)
    .map(({ row, start, end }) => ({
      row,
      oldPrice: start,
      newPrice: end,
      changePercent: ((end - start) / start) * 100,
    }))
    .filter((drop) => -drop.changePercent >= minDropPercent)
    .sort((a, b) => a.changePercent - b.changePercent);

  const gone = rows
    .filter((row) => row.is_active === 0 && row.inactive_since >= from && row.inactive_since < to)
    .sort((a, b) => b.isWatched - a.isWatched || b.inactive_since - a.inactive_since);

  return {
    drops,
    gone,
    activeCount: rows.filter((row) => onMarketAt(row, to)).length,
    averagePerSqm: averagePerSqm(priced, period),
  };
}
