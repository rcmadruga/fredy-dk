/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/** @import { FormattedPriceChange } from '../utils/formatListing.js' */

/**
 * The figures of a change in one piece.
 *
 * A home that came back on the market at the price it left at, or whose price was unknown before, has
 * one price and not an arrow from it to itself.
 *
 * @param {FormattedPriceChange} change
 * @returns {string} Empty when no price is known.
 */
const priceMove = (change) =>
  change.oldPrice && change.newPrice && change.direction !== 'same'
    ? `${change.oldPrice} -> ${change.newPrice} (${change.changePercent})`
    : change.newPrice;

/**
 * What a batch holds, for the subject of a mail or the line above a list.
 *
 * @param {FormattedPriceChange[]} changes
 * @returns {string} "2 price change(s)", "1 home(s) back on the market", or both.
 */
export const countPriceChanges = (changes) => {
  const back = changes.filter((change) => change.kind === 'backOnMarket').length;
  const prices = changes.length - back;
  return [prices > 0 && `${prices} price change(s)`, back > 0 && `${back} home(s) back on the market`]
    .filter(Boolean)
    .join(' and ');
};

/**
 * One-line summary of a price change, for use as a notification title or subject.
 *
 * Both prices appear because the delta alone is not actionable - "8% off" says nothing about
 * whether the flat is now affordable - and the direction is spelled out in words rather than left
 * to a sign, since a minus buried in a push notification is easy to miss.
 *
 * @param {FormattedPriceChange} change
 * @returns {string}
 */
export const priceChangeTitle = (change) => [change.changeHeadline, priceMove(change)].filter(Boolean).join(': ');

/**
 * The detail lines beneath the summary.
 *
 * Kept identical across adapters on purpose: a user with both e-mail and push configured should not
 * have to work out whether the two are describing the same event.
 *
 * @param {FormattedPriceChange} change
 * @param {string} [baseUrl] Fredy's own base URL, when configured.
 * @returns {string}
 */
export const priceChangeBody = (change, baseUrl) => {
  const lines = [
    change.title,
    change.address ? `Address: ${change.address}` : null,
    change.size ? `Size: ${change.size}` : null,
    change.rooms ? `Rooms: ${change.rooms}` : null,
    change.link ? `Link: ${change.link}` : null,
    baseUrl && change.id ? `Open in Fredy: ${baseUrl}/#/listings/listing/${change.id}` : null,
  ];
  return lines.filter(Boolean).join('\n');
};

/**
 * Title and body joined, for adapters that take a single blob of text.
 *
 * @param {FormattedPriceChange} change
 * @param {string} [baseUrl]
 * @returns {string}
 */
export const priceChangeText = (change, baseUrl) => `${priceChangeTitle(change)}\n${priceChangeBody(change, baseUrl)}`;

/**
 * Reshape a price change so it can go through a listing-shaped renderer.
 *
 * The e-mail adapters share one Handlebars template built around a listing card. Giving price
 * changes their own template would mean a second layout to keep in step with the first for the sake
 * of one differing field, so instead the change is folded into the two fields that carry it: the
 * headline goes in front of the title, and the price cell shows the move rather than a single
 * number.
 *
 * @param {FormattedPriceChange} change
 * @returns {Object} A listing-shaped object.
 */
export const toPriceChangeListing = (change) => ({
  ...change,
  title: `${change.changeHeadline}: ${change.title}`,
  price: priceMove(change) || null,
});
