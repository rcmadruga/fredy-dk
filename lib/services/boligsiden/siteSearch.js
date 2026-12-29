/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * Turns a search URL copied from www.boligsiden.dk into the api.boligsiden.dk query that answers it.
 * Only the URL is read: the site itself is behind Cloudflare and is never fetched.
 *
 * The API silently ignores a parameter it does not know, which would widen a search without a word.
 * So anything not listed here is refused.
 *
 * Copied to `ui/src/services/jobs/boligsidenSearch.js`, because the frontend may not import out of
 * lib/. `test/ui/boligsidenSearchCopyInSync.test.js` keeps the two equal.
 */

const API = 'https://api.boligsiden.dk/search/cases';

/** The site's landsdel slug to the name the API's `provinces` wants. A slug there finds nothing. */
const PROVINCES = {
  'byen-koebenhavn': 'Byen København',
  'koebenhavns-omegn': 'Københavns omegn',
  nordsjaelland: 'Nordsjælland',
  bornholm: 'Bornholm',
  oestsjaelland: 'Østsjælland',
  'vest-og-sydsjaelland': 'Vest- og Sydsjælland',
  fyn: 'Fyn',
  sydjylland: 'Sydjylland',
  oestjylland: 'Østjylland',
  vestjylland: 'Vestjylland',
  nordjylland: 'Nordjylland',
};

/** The type as the site's path spells it, to the API's `addressTypes`. */
const TYPES = {
  villa: 'villa',
  raekkehus: 'terraced house',
  ejerlejlighed: 'condo',
  villalejlighed: 'villa apartment',
  andelsbolig: 'cooperative',
  fritidsbolig: 'holiday house',
  kolonihave: 'allotment',
  landejendom: 'farm',
  helaarsgrund: 'full year plot',
  fritidsgrund: 'holiday plot',
};

/** Query parameters the site and the API spell alike, each checked to narrow the API's answer. */
const SAME = [
  'priceMin',
  'priceMax',
  'areaMin',
  'areaMax',
  'numberOfRoomsMin',
  'numberOfRoomsMax',
  'lotAreaMin',
  'lotAreaMax',
  'yearBuiltFrom',
  'yearBuiltTo',
  'monthlyExpenseMin',
  'monthlyExpenseMax',
  'daysListedMin',
  'daysListedMax',
  'radius',
];

/** Parameters that take several values, which the API only reads repeated: `a,b` finds nothing. */
export const LIST_PARAMS = ['zipCodes', 'municipalities', 'provinces', 'energyLabels'];

/** Order and paging of the result page. Fredy sets its own. */
const IGNORED = ['sortBy', 'sortAscending', 'sortByDistanceCenter', 'page', 'perPage', 'per_page'];

/**
 * @typedef {Object} SiteSearch
 * @property {string|null} apiUrl The API query, null when the search cannot be carried over.
 * @property {'path'|'type'|'param'|null} problem
 * @property {string|null} detail The part of the URL that was not understood.
 */

const refused = (problem, detail) => ({ apiUrl: null, problem, detail });

/**
 * @param {string|null|undefined} url
 * @returns {SiteSearch|null} null when the URL is not one of the website's.
 */
export function siteSearchToApi(url) {
  const trimmed = String(url ?? '').trim();
  let parsed;
  let segments;
  try {
    parsed = new URL(/^[a-z][a-z\d+\-.]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (parsed.hostname.replace(/^www\./i, '') !== 'boligsiden.dk') return null;
    segments = parsed.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }

  const params = new URLSearchParams();
  const at = segments.indexOf('tilsalg');
  const area = segments.slice(0, at);
  const types = segments.slice(at + 1);
  if (at < 0 || types.length > 1) return refused('path', parsed.pathname);

  const typeList = types.length === 0 ? [] : types[0].split(',').filter(Boolean);
  const unknownType = typeList.find((type) => !Object.hasOwn(TYPES, type));
  if (unknownType != null) return refused('type', unknownType);
  if (typeList.length > 0) params.set('addressTypes', typeList.map((type) => TYPES[type]).join(','));

  if (area.length === 2 && area[0] === 'landsdel' && Object.hasOwn(PROVINCES, area[1])) {
    params.append('provinces', PROVINCES[area[1]]);
  } else if (area.length === 2 && area[0] === 'kommune') {
    params.append('municipalities', area[1]);
  } else if (area.length !== 0) {
    return refused('path', parsed.pathname);
  }

  for (const [name, value] of parsed.searchParams) {
    if (value === '' || IGNORED.includes(name)) continue;
    if (SAME.includes(name)) {
      params.append(name, value);
    } else if (LIST_PARAMS.includes(name)) {
      for (const part of value.split(',').filter(Boolean)) params.append(name, part);
    } else {
      return refused('param', name);
    }
  }

  // Readable, since the job form shows it: %20 and a plain comma instead of + and %2C.
  const query = params.toString().replace(/\+/g, '%20').replace(/%2C/g, ',');
  return { apiUrl: query === '' ? API : `${API}?${query}`, problem: null, detail: null };
}
