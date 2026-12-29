/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * BoligPortal, Denmark's largest rental portal and, unlike Boligsiden (sales only), one where most of
 * the rentals are - private landlords included, which is what Lejebolig (see lejebolig.js) lacks.
 *
 * The site sits behind a Cloudflare challenge that a plain request never clears (403), so this needs
 * the shared browser; `boligportalSearch.js` drives it and waits the challenge out. Measured with
 * Fredy's own browser settings, it clears in about ten seconds.
 *
 * The results are not read off the cards. The page is a server-rendered app that hydrates from one
 * JSON blob, `<script id="store">`, and the whole result list is in it as `props.page_props.results`:
 * 18 adverts of ~70 fields each, with the figures as numbers and the coordinates included. The cards'
 * markup is utility-class soup (`group border-border relative flex ...`) that changes with every
 * redesign; the data keys are the application's own. The rest of the blob is left alone, in
 * particular `similar_ads` (adverts from other places, shown under the results) and the
 * promoted-ads calls, which are not the search.
 *
 * The search URL is whatever the site itself browses to. Filters live in both the path and the query:
 *
 *   /lejligheder,rækkehuse,huse/hillerød/5-værelser/?min_size_m2=90&min_rental_period=0&newbuild=1
 *   /lejeboliger/hillerød/alle-værelser/?max_monthly_rent=18424&offset=18
 *
 * so a pasted URL is used as it is. `offset` counts adverts, not pages (18 to a page), and the page
 * names its successor in `next_page_url`, which is what is followed rather than a guess at the
 * arithmetic. `min_monthly_rent`/`max_monthly_rent` are the price range: `max_monthly_rent` is seen in
 * real URLs, `min_monthly_rent` is the page's own filter name for the other end.
 *
 * Prices are the monthly rent as advertised, so a figure compares like with like across the rental
 * providers here. What the advert states beside it is kept apart rather than added in: the running
 * costs some landlords charge on top (`monthly_rent_extra_costs`) become `charges`, with the rent
 * marked as quoted without them; the deposit, the prepaid rent, the lease period, the date the home is
 * free and a housing association's flag go into `rental` (see `services/rental/rentalTerms.js`, which
 * decides what a usable value is and is what another Danish portal would use too).
 *
 * The default order is newest first, and choosing it on the site is what removes the `order` parameter;
 * every other sort adds one (`order=RENT_ASC`, `order=SIZE_M2_DESC`). So there is no value to send for
 * "newest" - `sortByDateParam` stays unset - and the way to get it is to leave `order` out, which
 * {@link newestFirst} does to a pasted URL that has one. The same goes for `offset`: a URL copied from
 * the second page of a search would otherwise skip the first. What was read is still sorted by
 * `advertised_date` here, so the order holds across the pages read (see `MAX_PAGES`) whatever the site
 * does within one.
 */

import * as cheerio from 'cheerio';
import { buildHash, isOneOf, sleep } from '../utils.js';
import { fetchSearchHtml, STORE_SELECTOR } from '../services/boligportal/boligportalSearch.js';
import { publicationDate } from '../utils/publicationDate.js';
import { buildRentalTerms, parseMoveInTotal } from '../services/rental/rentalTerms.js';
import { probePageInBrowser } from '../services/extractor/browserPageProbe.js';
import logger from '../services/logger.js';
/** @import { ParsedListing } from '../types/listing.js' */
/** @import { ProviderConfig } from '../types/providerConfig.js' */

const BASE_URL = 'https://www.boligportal.dk/';

/**
 * How many result pages one run reads. Each is a full browser navigation through a Cloudflare
 * challenge, so this is a trade: a job that finds more new adverts between two runs than fit on the
 * pages read would miss the oldest of them, while every extra page is more load on a site that is
 * actively looking for automated visitors. Two pages is 36 adverts, which is well over what a search
 * usually turns up between runs.
 */
const MAX_PAGES = 2;

/** Pause between two pages of the same run, so they do not arrive back to back. */
const PAGE_DELAY_MS = 2500;
const PAGE_DELAY_JITTER_MS = 2000;

/**
 * The `page_props` of a BoligPortal page: the state its server-rendered app hydrates from, which is
 * where both the search results and a single advert's own data live.
 *
 * @param {string|null} html the page source
 * @returns {Object|null} null when the page carries no readable state
 */
function readPageProps(html) {
  if (!html) return null;

  const payload = cheerio.load(html)(STORE_SELECTOR).first().text();
  if (!payload) return null;

  try {
    const pageProps = JSON.parse(payload)?.props?.page_props;
    return pageProps != null && typeof pageProps === 'object' ? pageProps : null;
  } catch (error) {
    logger.error('Could not parse the BoligPortal page data.', error?.message || error);
    return null;
  }
}

/**
 * Read the search state out of a BoligPortal page.
 *
 * @param {string|null} html the page source
 * @returns {{ads: Object[], nextUrl: string|null}|null} `null` when the page carried no search state -
 *   a wall, an error page, or a change in how the site delivers its data. An empty result list is not
 *   that: it comes back as `{ads: [], nextUrl: null}`.
 */
export function readSearchPage(html) {
  const pageProps = readPageProps(html);
  if (pageProps == null) return null;

  try {
    if (!Array.isArray(pageProps.results)) return null;

    const next =
      typeof pageProps.next_page_url === 'string' && pageProps.next_page_url.length > 0
        ? pageProps.next_page_url
        : null;
    return { ads: pageProps.results, nextUrl: next == null ? null : new URL(next, BASE_URL).href };
  } catch (error) {
    logger.error('Could not parse the BoligPortal page data.', error?.message || error);
    return null;
  }
}

/**
 * The search URL as it has to be asked for: no sort of the user's choosing, and from the first page.
 *
 * A search saved with "cheapest first" would otherwise come back cheapest first, and this provider
 * reads only the first two pages of it - the newest adverts could sit beyond them and never be seen.
 *
 * @param {string} url the job's search URL
 * @returns {string} the same search, with `order` and `offset` removed; the url itself when it does
 *   not parse, which the navigation then reports as the failure it is
 */
export function newestFirst(url) {
  try {
    const parsed = new URL(url);
    parsed.searchParams.delete('order');
    parsed.searchParams.delete('offset');
    return parsed.href;
  } catch {
    return url;
  }
}

/**
 * @param {Object} ad
 * @returns {number} Epoch milliseconds the advert was put up, 0 when the page does not say.
 */
const advertisedAt = (ad) => publicationDate(ad?.advertised_date) ?? publicationDate(ad?.created) ?? 0;

/**
 * @param {string} url the job's search URL
 * @param {any} browser the shared browser of the current job run
 * @returns {Promise<Object[]>} the adverts of the first `MAX_PAGES` pages, newest first
 * @throws When the first page could not be had, so a wall or a change in the page is a failed run
 *   rather than a quiet "no listings".
 */
async function getListings(url, browser) {
  /** @type {Map<string, Object>} */
  const adverts = new Map();
  let pageUrl = newestFirst(url);

  for (let page = 0; page < MAX_PAGES && pageUrl != null; page++) {
    const search = readSearchPage(await fetchSearchHtml(pageUrl, browser));

    if (search == null) {
      if (page === 0) {
        throw new Error('BoligPortal did not return a search page - blocked, or its page data has changed.');
      }
      // A later page failing costs only the older adverts; what was read is still worth having.
      logger.warn(`BoligPortal page ${page + 1} of this search could not be read; using the pages before it.`);
      break;
    }

    for (const ad of search.ads) {
      if (ad?.id != null) adverts.set(String(ad.id), ad);
    }

    pageUrl = search.nextUrl;
    if (pageUrl != null && page + 1 < MAX_PAGES) {
      await sleep(PAGE_DELAY_MS + Math.random() * PAGE_DELAY_JITTER_MS);
    }
  }

  return [...adverts.values()].sort((a, b) => advertisedAt(b) - advertisedAt(a));
}

/**
 * @param {unknown} value
 * @returns {number|null} the figure when it is a finite number, else null
 */
function toNumber(value) {
  const parsed = typeof value === 'number' ? value : Number(value);
  return value != null && value !== '' && Number.isFinite(parsed) ? parsed : null;
}

/**
 * "Bakkegade 23, 3400 Hillerød" - a Danish address as it is written: street and number, then
 * postcode and town. The street can be missing (some landlords hide it), and then the postcode and
 * town are what is left.
 *
 * @param {Object} ad
 * @returns {string|null}
 */
function buildAddress(ad) {
  const street = [ad.street_name, ad.street_number]
    .filter((part) => part != null && String(part).trim() !== '')
    .join(' ');
  const town = [ad.postal_code, ad.city].filter((part) => part != null && String(part).trim() !== '').join(' ');
  const full = [street, town].filter((part) => part.length > 0).join(', ');
  return full.length > 0 ? full : null;
}

/**
 * The first picture that is a photo. A floor plan is often the first image of a flat, and as a card's
 * thumbnail it says nothing about the place.
 *
 * @param {Object} ad
 * @returns {string|null}
 */
function pickImage(ad) {
  const images = Array.isArray(ad.images) ? ad.images : [];
  return (
    (images.find((image) => image?.url && !image.is_floor_plan) ?? images.find((image) => image?.url))?.url ?? null
  );
}

/**
 * @param {Object} ad one entry of `page_props.results`
 * @returns {ParsedListing}
 */
function normalize(ad) {
  const price = toNumber(ad.monthly_rent);
  const address = buildAddress(ad);
  const latitude = toNumber(ad.location?.lat);
  const longitude = toNumber(ad.location?.lng);

  return {
    // The price goes into the hash, so a reduction does not pass unnoticed: the link then says it
    // is an advert Fredy knows, see `priceTracking` below. As text: `buildHash` skips anything without a length, so a number - the
    // price as it arrives - would be dropped and leave the id the advert's own, whatever it costs.
    id: buildHash(String(ad.id), price == null ? null : String(price)),
    title: ad.title || address,
    link: ad.url ? new URL(ad.url, BASE_URL).href : null,
    price,
    size: toNumber(ad.size_m2),
    rooms: toNumber(ad.rooms),
    address,
    description: ad.description || null,
    image: pickImage(ad),
    publishedAt: advertisedAt(ad) || undefined,
    ...buildRentalTerms({
      rent: price,
      extraCosts: ad.monthly_rent_extra_costs,
      deposit: ad.deposit,
      prepaidRent: ad.prepaid_rent,
      // Many adverts state the total themselves ("Indflytningspris: 24.050 kr."); it is read from the
      // text because the page has no field of its own for it that has been seen.
      moveInTotal: parseMoveInTotal(ad.description),
      // 0 is an open-ended lease; the same field the site's own `min_rental_period` filter is on.
      leasePeriodMonths: ad.rental_period,
      availableFrom: ad.available_from,
      socialHousing: ad.social_housing,
    }),
    // The page's own coordinates, so a listing is placed without a geocoding request - which
    // matters for the ones whose street is hidden and would not geocode to anything useful.
    ...(latitude != null && longitude != null ? { latitude, longitude } : {}),
  };
}

/**
 * Whether an advert is one a person could still answer. The list should only hold live ones; this is
 * for the odd draft or withdrawn entry, and it only rejects what says outright that it is not live.
 *
 * @param {Object} ad
 * @returns {boolean}
 */
function isLive(ad) {
  return ad?.deleted !== true && (ad?.state == null || /^ACTIVE/i.test(String(ad.state)));
}

/**
 * @param {ParsedListing} o
 * @param {string[]} appliedBlackList
 * @returns {boolean}
 */
function applyBlacklist(o, appliedBlackList) {
  return (
    o.title != null &&
    !isOneOf(o.title, appliedBlackList) &&
    !isOneOf(o.address, appliedBlackList) &&
    !isOneOf(o.description, appliedBlackList)
  );
}

/** The advert's own id, which the link ends with: `.../23m2-1-vaer-id-5671615`. */
const ADVERT_ID_IN_LINK = /-id-(\d+)(?:[/?#]|$)/;

/** Keys holding other adverts (the results and what is shown under them), never the one asked for. */
const OTHER_ADVERTS_KEYS = new Set(['results', 'similar_ads', 'promoted_ads']);

/**
 * Find one advert's own record inside a page's state.
 *
 * The state of an advert page is not shaped like the search page's, and it is not documented, so
 * this looks for the record by what identifies it - an object with the advert's id and a
 * `description` - a few levels down, rather than by a path that a redesign would move. Lists of other
 * adverts are skipped: they can carry the same fields for a different flat.
 *
 * @param {unknown} node
 * @param {string} advertId
 * @param {number} [depth]
 * @returns {Object|null}
 */
function findAdvert(node, advertId, depth = 0) {
  if (node == null || typeof node !== 'object' || depth > 5) return null;

  if (!Array.isArray(node) && String(node.id) === advertId && typeof node.description === 'string') {
    return node;
  }

  for (const [key, child] of Object.entries(node)) {
    if (OTHER_ADVERTS_KEYS.has(key)) continue;
    const found = findAdvert(child, advertId, depth + 1);
    if (found != null) return found;
  }
  return null;
}

/**
 * What an advert page says that the search result did not: the full description, and the address and
 * date where the page has them.
 *
 * @param {string|null} html the advert page source
 * @param {string} advertId
 * @returns {{description: string|null, address: string|null, publishedAt: number|null}|null} null when
 *   the page holds no state or no record of this advert
 */
export function readAdvertDetail(html, advertId) {
  const advert = findAdvert(readPageProps(html), advertId);
  if (advert == null) return null;

  const description = advert.description.replace(/\r\n/g, '\n').trim();
  return {
    description: description.length > 0 ? description : null,
    address: buildAddress(advert),
    publishedAt: advertisedAt(advert) || null,
  };
}

/**
 * Read a listing's own page for the full description.
 *
 * The page is behind the same Cloudflare challenge as the search, so it goes through the same
 * navigation (`fetchSearchHtml` waits for the page state, which an advert page carries too) and needs
 * the browser the caller passes in. Without one there is nothing to do, and the listing is handed
 * back as it came. Only fills what the page states: an empty answer never overwrites what the search
 * had.
 *
 * @param {ParsedListing} listing
 * @param {any} browser the shared browser of the current job run, or the one a manual fetch launched
 * @returns {Promise<ParsedListing>}
 */
async function fetchDetails(listing, browser) {
  const advertId = listing?.link?.match(ADVERT_ID_IN_LINK)?.[1];
  if (advertId == null || browser == null) return listing;

  try {
    const detail = readAdvertDetail(await fetchSearchHtml(listing.link, browser), advertId);
    if (detail == null) {
      logger.warn(`BoligPortal: no advert data on the page of ${listing.id}.`);
      return listing;
    }
    if (detail.description != null) {
      listing.description = detail.description;
      // The full text may state the move-in total where the search result's did not.
      const stated = buildRentalTerms({
        rent: listing.price,
        moveInTotal: parseMoveInTotal(listing.description),
      }).rental;
      if (stated?.moveInTotal != null) listing.rental = { ...listing.rental, moveInTotal: stated.moveInTotal };
    }
    if (detail.address != null) listing.address = detail.address;
    if (detail.publishedAt != null) listing.publishedAt = detail.publishedAt;
  } catch (error) {
    logger.warn(`BoligPortal: could not read the detail page of ${listing.id}.`, error?.message || error);
  }

  return listing;
}

/**
 * The rent an advert's own page states now, for the price tracker.
 *
 * @param {{link: string}} listing
 * @param {any} browser the price tracker's browser
 * @returns {Promise<number|null>} null when the page is a wall, is gone, or does not state it
 */
async function readRent(listing, browser) {
  const advertId = listing?.link?.match(ADVERT_ID_IN_LINK)?.[1];
  if (advertId == null || browser == null) return null;
  return readAdvertRent(await fetchSearchHtml(listing.link, browser), advertId);
}

/**
 * @param {string|null} html the advert page source
 * @param {string} advertId
 * @returns {number|null} the monthly rent as the search states it, without the costs on top
 */
export function readAdvertRent(html, advertId) {
  return toNumber(findAdvert(readPageProps(html), advertId)?.monthly_rent);
}

/**
 * Whether an advert is still up. Only the browser can ask: Cloudflare answers node with 403 either way.
 *
 * Seen on 2026-12-29: a removed advert answers 404, a let one redirects to the town's search with
 * `ad_rented_out_redirect`, and a renamed one redirects to its current address. Any other page says
 * nothing, so only the two signals count as gone.
 *
 * @param {string} link
 * @param {any} browser the alive-checker's browser
 * @returns {Promise<number>} 1 when up, 0 when gone, -1 without an answer.
 */
function browserActivityProbe(link, browser) {
  return probePageInBrowser(link, browser, {
    isAdvert: (url) => !url.searchParams.has('ad_rented_out_redirect'),
    isWall: (title) => title.includes('Just a moment'),
  });
}

/** @type {ProviderConfig} */
const config = {
  browserActivityProbe,
  url: null,
  requiredFieldNames: ['id', 'title', 'link', 'price', 'size', 'rooms', 'address'],
  // The results come from the page's JSON rather than its markup, so there is nothing to crawl.
  crawlContainer: null,
  crawlFields: {},
  // Newest first is the site's default and has no parameter of its own - see the file header.
  sortByDateParam: null,
  priceRangeParams: { min: 'min_monthly_rent', max: 'max_monthly_rent' },
  getListings: async (url, browser) => (await getListings(url, browser)).filter(isLive),
  normalize,
  fetchDetails,
  // Each detail page is a browser navigation through a Cloudflare challenge, so they are spaced out.
  detailFetchDelayMs: 3000,
  detailFetchJitterMs: 2000,
  // The search shows the rent of the newest adverts; an older one has left the pages a run reads, and
  // its own page is asked by the price tracker.
  priceTracking: { fromSearch: true, browserProbe: readRent },
};

export const metaInformation = {
  countries: ['dk'],
  currency: 'DKK',
  name: 'BoligPortal',
  baseUrl: BASE_URL,
  id: 'boligportal',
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
