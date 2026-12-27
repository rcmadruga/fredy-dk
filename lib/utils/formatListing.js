/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { formatTravelTimes } from './formatTravelTimes.js';
import { DEFAULT_CURRENCY, currencySymbol } from '../services/providers/currencies.js';

/** @import { ParsedListing } from '../types/listing.js' */

/**
 * @typedef {Omit<import('../types/listing.js').ParsedListing, 'price' | 'size' | 'rooms'> & {
 *   price: string | null,
 *   size: string | null,
 *   rooms: string | null,
 *   commute: string | null,
 *   saleCosts: string | null,
 * }} FormattedListing
 */

/**
 * The word for "rooms" per UI language.
 *
 * The unit used to be hard-coded as "Zimmer", so every notification was German however the user
 * had set the interface. Currency and area carry no language, so only this one needs a table.
 * An unknown language falls back to English rather than to German.
 * @type {Record<string, string>}
 */
const ROOMS_LABEL = {
  de: 'Zimmer',
  en: 'rooms',
  tr: 'Odalar',
};

/**
 * German digit grouping for every price, whatever the UI language or currency: "1200000 €" is hard
 * to read at a glance in a push notification, and Danish writes its kroner with the same dots.
 */
const PRICE_FORMAT = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });

/**
 * Formats a price with thousands separators and its provider's unit, e.g. `1000000` becomes
 * `1.000.000 €`, or `1.000.000 kr.` for a provider that declares DKK.
 *
 * @param {number} price
 * @param {string} [currency='EUR'] ISO 4217 code of the listing's prices.
 * @returns {string}
 */
export const formatPrice = (price, currency = DEFAULT_CURRENCY) =>
  `${PRICE_FORMAT.format(price)} ${currencySymbol(currency)}`;

/**
 * The words around the two sale figures per UI language. "Ejerudgift" is the Danish term and stays as
 * it is: a buyer in Denmark knows it by that name, and a translation would be a different word.
 * @type {Record<string, {perMonth: string}>}
 */
const SALE_COSTS_LABEL = {
  de: { perMonth: 'Monat' },
  en: { perMonth: 'month' },
  tr: { perMonth: 'ay' },
};

/**
 * The one line a Danish for-sale listing adds to a notification: the owner's monthly costs and the
 * price per square metre, e.g. `Ejerudgift 3.900 kr./month | 26.322 kr./m²`.
 *
 * Only for a listing priced in kroner whose advert states at least one of the two; nothing for a
 * rental or a German sale, so their notifications read exactly as before.
 *
 * @param {import('../types/listing.js').ParsedListing} listing Carries its own `currency`.
 * @param {string} language UI language of the job's owner.
 * @returns {string|null}
 */
export const formatSaleCosts = (listing, language) => {
  const currency = listing?.currency;
  if (currency !== 'DKK') return null;
  const sale = listing?.sale;
  const { perMonth } = SALE_COSTS_LABEL[language] ?? SALE_COSTS_LABEL.en;
  const parts = [];
  if (Number.isFinite(sale?.ownerCostMonthly)) {
    parts.push(`Ejerudgift ${formatPrice(sale.ownerCostMonthly, currency)}/${perMonth}`);
  }
  if (Number.isFinite(sale?.pricePerM2)) {
    parts.push(`${formatPrice(sale.pricePerM2, currency)}/m²`);
  }
  return parts.length > 0 ? parts.join(' | ') : null;
};

/**
 * Formats a listing's numerical fields (price, size, rooms) into strings with their respective units.
 *
 * @param {import('../types/listing.js').ParsedListing} listing The original listing object.
 * @param {string} [language='en'] UI language of the job's owner, as stored in their settings.
 * @returns {FormattedListing} A copy of the listing with formatted strings for price, size, and rooms.
 */
export const formatListing = (listing, language = 'en') => {
  const rooms = ROOMS_LABEL[language] ?? ROOMS_LABEL.en;
  return {
    ...listing,
    price: listing.price != null ? formatPrice(listing.price, listing.currency) : null,
    size: listing.size != null ? `${listing.size} m²` : null,
    rooms: listing.rooms != null ? `${listing.rooms} ${rooms}` : null,
    // Null unless a router actually answered for this listing. Adapters drop it with the same
    // `filter(Boolean)` they already use for a missing price, so a listing whose travel times are
    // not computed yet reads exactly as it did before this feature existed.
    commute: formatTravelTimes(listing.travelTimes, language),
    // Null except for a Danish sale whose advert states its running costs or its price per m².
    saleCosts: formatSaleCosts(listing, language),
  };
};

/**
 * Headline wording per direction and UI language.
 *
 * Adapters render wildly different message formats, so the one thing they must not each reinvent is
 * the phrasing of what happened - a "price change" that turns out to be an increase reads as a
 * trick if only the notification's own layout distinguishes the two.
 * @type {Record<string, {down: string, up: string}>}
 */
const PRICE_CHANGE_LABEL = {
  de: { down: 'Preis gesenkt', up: 'Preis erhöht' },
  en: { down: 'Price reduced', up: 'Price increased' },
  tr: { down: 'Fiyat düştü', up: 'Fiyat arttı' },
  da: { down: 'Prisen er sat ned', up: 'Prisen er sat op' },
  es: { down: 'Precio rebajado', up: 'Precio subido' },
  fr: { down: 'Prix baissé', up: 'Prix augmenté' },
  it: { down: 'Prezzo ribassato', up: 'Prezzo aumentato' },
};

/**
 * "Back on the market after 63 days", per UI language. Both forms are written out, because a plural
 * is not the singular plus an ending in every one of them.
 * @type {Record<string, (days: number) => string>}
 */
const BACK_ON_MARKET_LABEL = {
  da: (days) => `Igen på markedet efter ${days} ${days === 1 ? 'dag' : 'dage'}`,
  de: (days) => `Wieder auf dem Markt nach ${days} ${days === 1 ? 'Tag' : 'Tagen'}`,
  en: (days) => `Back on the market after ${days} ${days === 1 ? 'day' : 'days'}`,
  es: (days) => `De nuevo en el mercado tras ${days} ${days === 1 ? 'día' : 'días'}`,
  fr: (days) => `De retour sur le marché après ${days} ${days === 1 ? 'jour' : 'jours'}`,
  it: (days) => `Di nuovo sul mercato dopo ${days} ${days === 1 ? 'giorno' : 'giorni'}`,
  tr: (days) => `${days} gün sonra yeniden ilanda`,
};

/**
 * @typedef {Object} PriceChange
 * @property {'backOnMarket'} [kind] Set when the news is not the price but that the home is on the
 *   market again. Its prices are the ones before and after, and either may be null.
 * @property {number} [offlineDays] How long it was gone, with `kind: 'backOnMarket'`.
 * @property {import('../types/listing.js').ParsedListing} listing The listing, with its new price already applied.
 * @property {number|null} oldPrice
 * @property {number|null} newPrice
 * @property {number} changePercent Signed, negative for a reduction.
 * @property {'up'|'down'|'same'} direction `same` only for a home back at its old or an unknown price.
 */

/**
 * @typedef {import('./formatListing.js').FormattedListing & {
 *   oldPrice: string,
 *   newPrice: string,
 *   changePercent: string,
 *   direction: 'up'|'down'|'same',
 *   changeHeadline: string,
 *   kind?: 'backOnMarket',
 *   offlineDays?: number,
 * }} FormattedPriceChange
 */

/**
 * Format a price change for a notification adapter.
 *
 * Returns a {@link FormattedListing} - so an adapter can render it with the exact code path it
 * already uses for a new listing - plus the change itself as pre-formatted strings. Adapters must
 * not compute the percentage themselves; rounding it in seventeen places is seventeen chances to
 * disagree about what the same change was.
 *
 * @param {PriceChange} change
 * @param {string} [language='en'] UI language of the job's owner.
 * @returns {FormattedPriceChange}
 */
export const formatPriceChange = (change, language = 'en') => {
  const labels = PRICE_CHANGE_LABEL[language] ?? PRICE_CHANGE_LABEL.en;
  const percent = Math.abs(change.changePercent).toFixed(1);
  const { currency } = change.listing;
  const back = change.kind === 'backOnMarket';
  return {
    ...formatListing(change.listing, language),
    // Empty only for a home back on the market whose advert stated no price, before or now.
    oldPrice: change.oldPrice == null ? '' : formatPrice(change.oldPrice, currency),
    newPrice: change.newPrice == null ? '' : formatPrice(change.newPrice, currency),
    // Signed and with the unit, so an adapter can drop it straight into a line of text.
    changePercent: `${change.changePercent < 0 ? '-' : '+'}${percent} %`,
    direction: change.direction,
    changeHeadline: back
      ? (BACK_ON_MARKET_LABEL[language] ?? BACK_ON_MARKET_LABEL.en)(change.offlineDays)
      : labels[change.direction],
    ...(back ? { kind: change.kind, offlineDays: change.offlineDays } : {}),
  };
};
