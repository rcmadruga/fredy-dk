/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { num } from '../constants.js';
import { normalizeBand } from '../listingFilter.js';
import { monthsToYears } from '../amortization.js';
import { computeDanishResult, isDanishProfileComplete } from './result.js';

/**
 * The band for homes priced in kroner. Unlike a price window it cannot be written as a range: the
 * Danish verdict depends on the home's own ejerudgift and valuation as well as its price, so the
 * storage layer scores the candidates with {@link danishVerdictForListing} and keeps those in the band.
 *
 * @typedef {Object} DanishAffordabilityBand
 * @property {'affordable'|'stretch'|'unaffordable'} band
 * @property {string[]} providers Ids of the providers priced in kroner.
 * @property {import('../../../types/finance.js').FinanceProfile} profile The stored profile.
 */

/**
 * What the storage layer needs to answer an affordability band for homes priced in kroner.
 *
 * @param {unknown} band The band as the request named it.
 * @param {import('../../../types/finance.js').FinanceProfile|null} profile The profile as stored.
 * @param {string[]} providers Ids of the providers priced in kroner.
 * @returns {DanishAffordabilityBand|null} `null` for an unknown band, a profile too thin for the
 *   Danish model, or an installation with no such provider.
 */
export function danishBandFor(band, profile, providers) {
  const normalized = normalizeBand(band);
  if (normalized == null || providers.length === 0 || !isDanishProfileComplete(profile)) return null;
  return { band: normalized, providers, profile };
}

/**
 * Run one advert through the Danish model: the profile with the advert's price in place of the
 * calculator's, and the advert's own sale terms (ejerudgift, public valuation, land tax) winning
 * over anything typed on the page.
 *
 * This is the one place a listing becomes a Danish result, so the verdict chip, the affordability
 * filter and the sweep behind `/api/finance/affordability` cannot disagree about a single home.
 *
 * @param {{price?: number|null, sale_terms?: import('../../sale/saleTerms.js').SaleTerms|null}} listing
 * @param {import('../../../types/finance.js').FinanceProfile} rawProfile The profile as stored.
 * @returns {Object|null} `computeDanishResult`'s answer, or `null` when the profile is too thin for
 *   the Danish model or the advert has no usable price.
 */
export function danishResultForListing(listing, rawProfile) {
  const price = num(listing?.price, NaN);
  if (!Number.isFinite(price) || price <= 0 || !isDanishProfileComplete(rawProfile)) {
    return null;
  }
  return computeDanishResult(
    { ...rawProfile, financing: { ...rawProfile.financing, purchasePrice: price } },
    { saleTerms: listing.sale_terms ?? null },
  );
}

/**
 * The affordability verdict of a home priced in kroner.
 *
 * @param {{price?: number|null, sale_terms?: Object|null}} listing
 * @param {import('../../../types/finance.js').FinanceProfile} rawProfile
 * @returns {'affordable'|'stretch'|'unaffordable'|null} `null` when nothing can be judged.
 */
export function danishVerdictForListing(listing, rawProfile) {
  return danishResultForListing(listing, rawProfile)?.verdict ?? null;
}

/**
 * How close a home comes to what a bank allows: the tightest of the three tests, 1 at its limit.
 *
 * @param {Object} result `computeDanishResult`'s answer for a complete profile.
 * @returns {number} Infinity where there is no room or no cash at all.
 */
function bankRatioOf({ bank, dk }) {
  const over = (used, room) => (room > 0 ? used / room : Infinity);
  return Math.max(
    over(bank.debtFactor.value, bank.debtFactor.max),
    over(dk.totalMonthly.net, bank.maxMonthlyHousing),
    over(dk.cashNeeded, dk.params.cashAvailable),
  );
}

/**
 * A Danish listing in the shape the affordability sweep returns for a German one (`scoreListing`),
 * so the panel and the scatter plot read both without knowing which model produced them. Amounts
 * are kroner and `currency` says so.
 *
 * @param {{id?: string, title?: string, address?: string, price?: number|null, sale_terms?: Object|null}} listing
 * @param {import('../../../types/finance.js').FinanceProfile} rawProfile
 * @returns {Object|null} `null` when nothing can be judged.
 */
export function scoreDanishListing(listing, rawProfile) {
  const result = danishResultForListing(listing, rawProfile);
  if (result == null) {
    return null;
  }
  const { dk } = result;
  return {
    id: listing.id ?? null,
    title: listing.title ?? null,
    address: listing.address ?? null,
    currency: result.currency,
    price: dk.purchasePrice,
    loanAmount: dk.funding.totalNominal,
    closingCosts: dk.oneOff.total,
    monthlyPayment: dk.totalMonthly.net,
    payoffMonths: dk.payoffMonths,
    payoffYears: monthsToYears(dk.payoffMonths),
    totalInterest: dk.debt.totalInterest,
    restschuld: dk.debt.atYearsBalance,
    neverPaysOff: false,
    rateShareOfNetIncome: result.rateShareOfNetIncome,
    verdict: result.verdict,
    bankRatio: bankRatioOf(result),
  };
}
