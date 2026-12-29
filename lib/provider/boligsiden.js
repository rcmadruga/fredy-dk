/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * Boligsiden, the Danish portal that aggregates listings from most Danish estate agents (EDC,
 * Nybolig, home, danbolig, ...) into one search.
 *
 * www.boligsiden.dk itself sits behind a Cloudflare challenge that a plain request never clears, but
 * its own frontend calls a separate JSON API - api.boligsiden.dk - that answers a bare request with
 * no challenge at all. This provider talks to that API directly, the same way flatfox.js does for
 * the Swiss site whose bot wall is on the HTML but not the API behind it.
 *
 * That API's own robots.txt disallows every path for every agent. Nothing here works around that in
 * a technical sense - it is a deliberate choice for a self-hosted, personal-use search that polls
 * once per job interval, not a scraper hitting the site at volume or redistributing what it reads.
 *
 * A job's search URL is either the address of a results page on www.boligsiden.dk, translated by
 * {@link siteSearchToApi} (the page itself is never fetched), or an api.boligsiden.dk query built by
 * hand:
 *
 *   https://api.boligsiden.dk/search/cases?addressTypes=villa,condo&zipCodes=5000&priceMax=3000000
 *
 * For-sale listings only. Boligsiden's own frontend has no rental ("leje") search at all -
 * verified both empirically (every transaction-type parameter guessed against this endpoint is
 * silently ignored; every returned price is purchase-price-sized) and against `boligvagten`, an
 * independent open-source Danish housing watcher, whose own Boligsiden module is scoped the same
 * way and sources DK rentals from entirely different sites instead. A rental search needs a
 * different provider against one of those.
 *
 * Query parameters (all optional, combine freely):
 *   addressTypes - comma-separated, one or more of: villa, terraced house, condo, holiday house,
 *                  allotment, cooperative, farm, full year plot, holiday plot, villa apartment,
 *                  cattle farm, pig farm, plant farm, forest, hobby farm, special, houseboat,
 *                  garage, parking, business, double house, multiple family house, room
 *   zipCodes     - a Danish postal code, repeated for more: zipCodes=2820&zipCodes=2860
 *   municipalities - a municipality slug (gentofte, hoeje-taastrup), repeated for more
 *   provinces    - a landsdel by name (Københavns omegn), repeated for more
 *   The API answers nothing to `zipCodes=2820,2860`; only addressTypes takes a comma list.
 *   {@link getListings} splits such a list, so a URL written that way still works.
 *   priceMin / priceMax - purchase price bounds, in DKK
 */

import { buildHash, isOneOf } from '../utils.js';
import logger from '../services/logger.js';
import { LIST_PARAMS, siteSearchToApi } from '../services/boligsiden/siteSearch.js';
import { buildSaleTerms } from '../services/sale/saleTerms.js';
/** @import { ParsedListing } from '../types/listing.js' */
/** @import { ProviderConfig } from '../types/providerConfig.js' */

const BASE_URL = 'https://www.boligsiden.dk/';
const SEARCH_ENDPOINT = 'https://api.boligsiden.dk/search/cases';

/**
 * How many cases to ask for. A search scoped to a city or a handful of postcodes rarely exceeds
 * this, and like flatfox's MAX_PINS, a job only cares about the newest handful anyway - dedup
 * against already-known listings happens by hash, not by walking every page of a huge result set.
 */
const PAGE_SIZE = 300;

/**
 * @param {string} url the job's search URL
 * @returns {Promise<Object[]>}
 */
async function getListings(url) {
  const site = siteSearchToApi(url);
  if (site != null && site.apiUrl == null) {
    logger.error(`Fredy cannot read this Boligsiden search (${site.problem}: ${site.detail}): ${url}`);
    return [];
  }

  let params;
  try {
    params = new URL(site?.apiUrl ?? url).searchParams;
  } catch {
    logger.error(`Could not read the Boligsiden search URL: ${url}`);
    return [];
  }

  for (const name of LIST_PARAMS) {
    const values = params.getAll(name).flatMap((value) => value.split(','));
    params.delete(name);
    for (const value of values) params.append(name, value);
  }
  // The pipeline appends its sort order to the site URL, which the translation leaves out.
  for (const [name, value] of new URLSearchParams(config.sortByDateParam)) params.set(name, value);
  params.set('per_page', String(PAGE_SIZE));
  params.set('page', '1');

  const response = await fetch(`${SEARCH_ENDPOINT}?${params}`);
  if (!response.ok) {
    logger.error(`Error fetching listings from Boligsiden: ${response.status} ${response.statusText}`);
    return [];
  }

  const body = await response.json();
  return Array.isArray(body?.cases) ? body.cases : [];
}

/**
 * Read one of the API's numbers.
 *
 * Not `extractNumber`: that parser is built for German-formatted text scraped off a page. The API
 * answers with plain JSON numbers already, so all that is needed is a guard against null/NaN.
 *
 * @param {unknown} value
 * @returns {number|null}
 */
function toNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * The street address, as Danish addresses are written: road, house number, postcode and city.
 *
 * @param {any} address
 * @returns {string|null}
 */
function buildAddress(address) {
  if (address == null) {
    return null;
  }
  const street = [address.roadName, address.houseNumber].filter(Boolean).join(' ');
  const town = [address.zipCode, address.cityName].filter(Boolean).join(' ');
  const full = [street, town].filter((part) => part != null && String(part).trim().length > 0).join(', ');
  return full.length > 0 ? full : null;
}

/**
 * The largest image the API offers for a case, since `imageSources` is sorted smallest first.
 *
 * @param {any} o
 * @returns {string|null}
 */
function largestImage(o) {
  const sources = o.defaultImage?.imageSources;
  if (!Array.isArray(sources) || sources.length === 0) {
    return null;
  }
  return sources[sources.length - 1]?.url ?? null;
}

/**
 * The building the home is judged by: the largest one on the plot. An address lists every building
 * (a house and its garage, an annex), and the year built of the garage is not the year built of the home.
 *
 * @param {any} address
 * @returns {any|null}
 */
function mainBuilding(address) {
  const buildings = Array.isArray(address?.buildings) ? address.buildings : [];
  return buildings.reduce(
    (best, building) => (best == null || (building?.housingArea ?? 0) > (best.housingArea ?? 0) ? building : best),
    null,
  );
}

/** The postcode inside a home's address slug: `vej-3-3--8000-aarhus-c`. */
const ZIP_IN_HOME_LINK = /^https:\/\/www\.boligsiden\.dk\/adresse\/(?:[^/?#]*-)?(\d{4})-[^/?#]*$/;

/** Cases asked for per request of the alive check, and the most requests for one postcode. */
const PROBE_PAGE_SIZE = 500;
const PROBE_MAX_PAGES = 4;

/** How long one reading of a postcode answers for, so an alive check of many homes asks once. */
const CASES_FRESH_MS = 60 * 1000;

/** @type {Map<string, {readAt: number, cases: Promise<{links: Set<string>, complete: boolean}>}>} */
const readings = new Map();

/**
 * Every home on sale in one postcode.
 *
 * @param {string} zip
 * @returns {Promise<{links: Set<string>, complete: boolean}>} The links of what could be read, and
 *   whether that is all there is.
 */
async function readPostcode(zip) {
  const links = new Set();
  let read = 0;
  for (let page = 1; page <= PROBE_MAX_PAGES; page++) {
    const response = await fetch(`${SEARCH_ENDPOINT}?zipCodes=${zip}&per_page=${PROBE_PAGE_SIZE}&page=${page}`);
    if (!response.ok) break;
    const body = await response.json();
    const cases = Array.isArray(body?.cases) ? body.cases : [];
    for (const c of cases) links.add(normalize(c).link);
    read += cases.length;
    if (cases.length > 0 && read >= body.totalHits) return { links, complete: true };
    if (cases.length === 0) break;
  }
  return { links, complete: false };
}

/**
 * Whether a home is still on sale.
 *
 * A case's own address on the API answers with a bot check, so the search of the home's postcode is
 * asked instead. An empty one is no answer. A link to an agent's own page, stored before the API
 * stopped sending those, names no postcode, and such a home counts as online.
 *
 * @param {string} link
 * @returns {Promise<number>} 1 when it is, 0 when it is not, -1 when the search could not be read.
 */
async function activityProbe(link) {
  const zip = link.match(ZIP_IN_HOME_LINK)?.[1];
  if (zip == null) return 1;
  let reading = readings.get(zip);
  if (reading == null || Date.now() - reading.readAt > CASES_FRESH_MS) {
    reading = { readAt: Date.now(), cases: readPostcode(zip) };
    readings.set(zip, reading);
  }
  try {
    const { links, complete } = await reading.cases;
    if (links.has(link)) return 1;
    return complete ? 0 : -1;
  } catch {
    return -1;
  }
}

/**
 * What the case states beyond the price, for the listing's `sale_terms`.
 *
 * Raw values go to {@link buildSaleTerms} untouched, not through `toNumber`: that turns a missing
 * field into 0, and here a missing field is "the advert did not say".
 *
 * @param {any} o
 * @returns {{sale?: import('../services/sale/saleTerms.js').SaleTerms}}
 */
function saleTermsOf(o) {
  const address = o.address ?? {};
  const building = mainBuilding(address);
  const total = o.timeOnMarket?.total;
  const currentRealtor = typeof o.realtor?.name === 'string' ? o.realtor.name.trim() : null;
  const realtors = Array.isArray(total?.realtors) ? total.realtors.map((r) => r?.realtorName) : [];
  const open = o.nextOpenHouse;

  return buildSaleTerms({
    ownerCostMonthly: o.monthlyExpense,
    downPayment: o.realEstate?.downPayment,
    grossPaymentMonthly: o.realEstate?.grossMortgage,
    netPaymentMonthly: o.realEstate?.netMortgage,
    pricePerM2: o.perAreaPrice,
    publicValuation: address.latestValuation,
    sales: address.registrations,
    daysOnMarket: { current: o.timeOnMarket?.current?.days ?? o.daysOnMarket, total: total?.days },
    // The realtor now holding the case is not a previous one. Only a home with more than one realtor
    // on record has previous ones at all.
    previousRealtors: realtors.filter((name) => typeof name === 'string' && name.trim() !== currentRealtor),
    priceChangePct: o.priceChangePercentage,
    energyLabel: o.energyLabel ?? address.energyLabel,
    lotArea: o.lotArea,
    basementArea: o.basementArea ?? building?.basementArea,
    bathrooms: o.numberOfBathrooms ?? building?.numberOfBathrooms,
    yearBuilt: o.yearBuilt ?? building?.yearBuilt,
    yearRenovated: building?.yearRenovated,
    heating: building?.heatingInstallation,
    landTaxPerMille: address.municipality?.landValueTaxLevelPerThousand,
    municipalTaxPct: address.municipality?.councilTaxPercentage,
    propertyType: o.addressType ?? address.addressType,
    floorPlanUrl: o.caseUrlFloorPlan,
    nextOpenHouse: open == null ? null : { date: open.date, signUpUrl: open.signUp === false ? null : open.signUpUrl },
  });
}

/**
 * @param {any} o
 * @returns {ParsedListing}
 */
function normalize(o) {
  return {
    // Only the case id ends up in the hash: `buildHash` skips a number, which the API's price is. A
    // reduction is therefore noticed by comparing prices, see `priceTracking` below.
    id: buildHash(o.caseID, o.priceCash),
    title: o.descriptionTitle || buildAddress(o.address) || '',
    // caseUrl pointed at the listing agent's own page (EDC, Nybolig, ...), but the API stopped sending
    // it (seen 2026-12-27), so the home's page on Boligsiden is what a listing links to now.
    link: o.caseUrl || (o.slug ? `${BASE_URL}adresse/${o.slug}` : null),
    price: toNumber(o.priceCash),
    size: toNumber(o.housingArea),
    rooms: toNumber(o.numberOfRooms),
    address: buildAddress(o.address),
    description: o.descriptionBody ?? null,
    image: largestImage(o),
    ...saleTermsOf(o),
  };
}

/**
 * @param {ParsedListing} o
 * @param {string[]} appliedBlackList
 * @returns {boolean}
 */
function applyBlacklist(o, appliedBlackList) {
  const titleNotBlacklisted = !isOneOf(o.title, appliedBlackList);
  const descNotBlacklisted = !isOneOf(o.description, appliedBlackList);
  return o.title != null && titleNotBlacklisted && descNotBlacklisted;
}

/** @type {ProviderConfig} */
const config = {
  url: null,
  requiredFieldNames: ['id', 'title', 'link', 'price', 'size', 'rooms', 'address'],
  crawlContainer: null,
  crawlFields: {},
  // Newest-first, verified empirically: `timeOnMarket.current.days` comes back ascending with this
  // pair set, versus no consistent order without it. Matters once a search exceeds PAGE_SIZE - the
  // freshest listings are the ones worth keeping in that case, not whichever happened to sort first.
  sortByDateParam: 'sortBy=daysListed&sortAscending=true',
  priceRangeParams: { min: 'priceMin', max: 'priceMax' },
  getListings,
  normalize,
  // The search answers with up to PAGE_SIZE cases and their current price, which covers a normal search
  // whole, so no page is opened per case.
  priceTracking: { fromSearch: true },
  activityProbe,
};

/**
 * @param {string} url
 * @returns {string|null} Why a website URL cannot be searched, null for one that can and for API URLs.
 */
function searchUrlProblem(url) {
  const site = siteSearchToApi(url);
  if (site == null || site.apiUrl != null) return null;
  const what = { path: 'the page', type: 'the property type', param: 'the filter' }[site.problem];
  return `Fredy cannot carry over ${what} "${site.detail}" from this Boligsiden URL.`;
}

export const metaInformation = {
  countries: ['dk'],
  currency: 'DKK',
  name: 'Boligsiden',
  baseUrl: BASE_URL,
  // Both are places a search URL comes from: the website, and the API for a query written by hand.
  searchHosts: ['boligsiden.dk', 'api.boligsiden.dk'],
  searchUrlProblem,
  id: 'boligsiden',
};

/**
 * Build a run-scoped provider configuration.
 *
 * @param {{url: string, enabled?: boolean}} sourceConfig
 * @param {string[]} [blacklist]
 * @returns {ProviderConfig}
 */
export const createConfig = (sourceConfig, blacklist = []) => ({
  ...config,
  enabled: sourceConfig.enabled,
  url: sourceConfig.url,
  filter: (listing) => applyBlacklist(listing, blacklist ?? []),
});

export { config };
