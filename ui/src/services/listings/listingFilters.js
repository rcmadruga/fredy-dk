/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describeCommuteFilter, parseCommuteFilter } from '../../components/transit/travelTimeFormat.js';
import {
  parseBound,
  parseList,
  parseNullableBoolean,
  parseNumber,
  parseString,
} from '../../hooks/useSearchParamState.js';
import { formatListingPrice } from '../price/priceService.js';
import { formatDecimal } from '../number/numberService.js';

/**
 * What the listings overview is filtered by, and how to say it out loud.
 *
 * The controls used to be eleven widgets in one wrapping row, all of them visible whether or not
 * they were doing anything. They live behind one button now, which only works if the page can still
 * answer "what am I actually looking at" - so the answer is computed here, as chips, and the button
 * carries the count.
 *
 * Kept apart from the component because it is the part worth asserting on: which values count as
 * filtering, what each one reads as, and that clearing one leaves the others alone.
 */

/**
 * The value of each filter that means "do not filter by this".
 *
 * Note that `active` is neutral at `null`, not at its URL default of `true`. The page opens showing
 * active listings only, which is a filter - a real one, hiding real rows - and pretending otherwise
 * would leave the user with no way to see that it is on.
 *
 * @type {Record<string, unknown>}
 */
export const NEUTRAL = {
  watch: null,
  pmin: null,
  pmax: null,
  qmin: null,
  qmax: null,
  smin: null,
  smax: null,
  rmin: null,
  rmax: null,
  place: null,
  cur: null,
  job: null,
  active: null,
  provider: null,
  status: null,
  afford: null,
  commute: null,
  down: null,
  fiber: null,
  mtech: null,
  mop: null,
  movein: null,
  mdated: null,
  ejmax: null,
  energy: null,
  relisted: null,
  reduced: null,
  explore: null,
  hidden: false,
};

/**
 * The URL state of every filter, for the two views that offer them: the overview and the map.
 *
 * Defined once so the two cannot disagree about a key, a codec or a default - they used to keep
 * their own lists, and the map's had three of the overview's twelve. Each view adds its own
 * non-filter keys (page and sort here, the basemap and overlays there) around this.
 *
 * `active` defaults to `true`: both pages open on active listings only. `mdated` rides along with
 * `movein` and `mop` with `mtech`, see {@link FILTER_KEYS}.
 *
 * @type {Record<string, {defaultValue: unknown, codec: Object}>}
 */
export const FILTER_URL_STATE = {
  watch: { defaultValue: null, codec: parseNullableBoolean },
  // The key facts, each a lower and an upper bound, either of which may be missing.
  pmin: { defaultValue: null, codec: parseBound },
  pmax: { defaultValue: null, codec: parseBound },
  qmin: { defaultValue: null, codec: parseBound },
  qmax: { defaultValue: null, codec: parseBound },
  smin: { defaultValue: null, codec: parseBound },
  smax: { defaultValue: null, codec: parseBound },
  rmin: { defaultValue: null, codec: parseBound },
  rmax: { defaultValue: null, codec: parseBound },
  place: { defaultValue: null, codec: parseList },
  // The currency the price bounds are in. Written together with them, so a bookmarked price filter
  // keeps meaning the same amount when the page later holds listings in more than one currency.
  cur: { defaultValue: null, codec: parseString },
  job: { defaultValue: null, codec: parseString },
  active: { defaultValue: true, codec: parseNullableBoolean },
  provider: { defaultValue: null, codec: parseString },
  status: { defaultValue: null, codec: parseString },
  afford: { defaultValue: null, codec: parseString },
  // Mode and ceiling in one key, as `transit:30`. Two keys would let a bookmarked URL carry half a
  // filter, which the server would then have to guess the other half of.
  commute: { defaultValue: null, codec: parseString },
  down: { defaultValue: null, codec: parseNumber },
  fiber: { defaultValue: null, codec: parseNullableBoolean },
  // Technology and operator are two keys rather than one packed value, unlike the commute filter
  // above: the operator is optional here, so half of it is a complete filter on its own.
  mtech: { defaultValue: null, codec: parseString },
  mop: { defaultValue: null, codec: parseString },
  // The window the home may be free in, as `2027-01-01..2027-03-31`; either end may be left open.
  // One packed key like the commute, so a bookmark cannot carry half of it.
  movein: { defaultValue: null, codec: parseString },
  // Leave out listings that state no date. Meaningless without `movein`, and cleared with it.
  mdated: { defaultValue: null, codec: parseNullableBoolean },
  // What a for-sale advert states, read from its sale terms: the highest ejerudgift per month, the worst
  // energy label (A to G), and two flags. None of them says anything about a rental.
  ejmax: { defaultValue: null, codec: parseNumber },
  energy: { defaultValue: null, codec: parseString },
  relisted: { defaultValue: null, codec: parseNullableBoolean },
  reduced: { defaultValue: null, codec: parseNullableBoolean },
  // Also show what a job keeps just outside its filters for the roulette. It widens the page instead of
  // narrowing it, but it changes what is on it, so it is named and removed like every other filter.
  explore: { defaultValue: null, codec: parseNullableBoolean },
  hidden: { defaultValue: false, codec: parseNullableBoolean },
};

/**
 * The filters, in the order they are shown.
 *
 * Written out rather than derived from `NEUTRAL`, because this is the reading order of the chip row
 * and the drawer - what the page is showing, then what has been done about it, then how well it
 * fits, then where it came from - and that should not be a side effect of how an object literal
 * happens to be typed.
 *
 * @type {string[]}
 */
export const FILTER_KEYS = [
  'hidden',
  'active',
  'watch',
  'price',
  'sqm',
  'size',
  'rooms',
  'place',
  'status',
  'afford',
  'movein',
  'ejmax',
  'energy',
  'relisted',
  'reduced',
  'commute',
  'down',
  'fiber',
  'mtech',
  'explore',
  'provider',
  'job',
];

/**
 * The "only listings that state a date" flag is not in `FILTER_KEYS` either: it only narrows a window
 * that is already set, so it would count as a second filter, and clearing the window has to take it
 * along.
 * @type {string}
 */
export const MOVE_IN_DATED_KEY = 'mdated';

/**
 * The mobile operator is not in `FILTER_KEYS` on purpose.
 *
 * It cannot filter anything on its own - the query needs a technology to turn the pair into a bit -
 * so counting it would report two filters where the user set one, and clearing the technology has
 * to take it along.
 * @type {string}
 */
export const MOBILE_OPERATOR_KEY = 'mop';

/**
 * The ceilings the ejerudgift filter offers, in kroner per month. Steps rather than a free number, like
 * the downstream filter's: a handful of round figures answers "what can I carry" and fits a dropdown.
 *
 * @type {number[]}
 */
export const OWNER_COST_STEPS = [2000, 3000, 4000, 5000, 7500, 10000];

/**
 * The energy labels the filter offers, best first. "B" means B or better; `A2020` and the like are an A.
 *
 * @type {string[]}
 */
export const ENERGY_LABELS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];

/**
 * The key facts that are a range, each made of the two URL keys holding its lower and its upper
 * bound. One filter each, not two: "3 to 5 rooms" is one thing to read and one thing to remove.
 *
 * @type {Record<string, [string, string]>}
 */
export const RANGE_FILTERS = {
  price: ['pmin', 'pmax'],
  sqm: ['qmin', 'qmax'],
  size: ['smin', 'smax'],
  rooms: ['rmin', 'rmax'],
};

/**
 * The ranges that are an amount of money, and so are only asked in one currency.
 * @type {string[]}
 */
export const MONEY_RANGES = ['price', 'sqm'];

/**
 * The currency the money ranges are in. Not in `FILTER_KEYS`, for the reason the mobile operator is
 * not: it filters nothing on its own, it says what the price bounds mean.
 * @type {string}
 */
export const CURRENCY_KEY = 'cur';

/**
 * Whether a range has a bound on either side.
 *
 * @param {string} key One of {@link RANGE_FILTERS}.
 * @param {Object} values
 * @returns {boolean}
 */
const hasBound = (key, values) => RANGE_FILTERS[key].some((urlKey) => values[urlKey] != null);

/**
 * Whether any money range is bounded, which is when the currency has to travel along.
 *
 * @param {Object} values
 * @returns {boolean}
 */
export const hasMoneyBound = (values) => MONEY_RANGES.some((key) => hasBound(key, values));

/**
 * Whether a filter is doing something.
 *
 * @param {string} key
 * @param {Object} values The full URL state.
 * @returns {boolean}
 */
export function isActiveFilter(key, values) {
  // Activity and the hidden view are one control wearing two keys: while hidden listings are shown,
  // `active` is forced to null and must not be counted as a second filter.
  if (key === 'active' && values.hidden === true) {
    return false;
  }
  // A window that holds no usable date filters nothing, so it does not count.
  if (key === 'movein') {
    return parseMoveInWindow(values.movein) != null;
  }
  if (RANGE_FILTERS[key] != null) {
    return hasBound(key, values);
  }
  return values[key] !== NEUTRAL[key];
}

/**
 * How many filters are on.
 *
 * @param {Object} values The full URL state.
 * @returns {number}
 */
export function countActiveFilters(values) {
  return FILTER_KEYS.filter((key) => isActiveFilter(key, values)).length;
}

/**
 * Which option the four-way activity control is on.
 *
 * @param {Object} values
 * @returns {'all'|'true'|'false'|'hidden'}
 */
export function showValueOf(values) {
  if (values.hidden === true) {
    return 'hidden';
  }
  return values.active === null ? 'all' : String(values.active);
}

/**
 * The URL patch for picking one of those four options.
 *
 * Both keys always travel together. Writing one without the other is how the page ends up showing
 * hidden listings that are also filtered to active, which matches nothing.
 *
 * @param {'all'|'true'|'false'|'hidden'} value
 * @returns {Object}
 */
export function showPatch(value) {
  if (value === 'hidden') {
    return { hidden: true, active: null, page: 1 };
  }
  return { hidden: false, active: value === 'all' ? null : value === 'true', page: 1 };
}

/**
 * The URL patch for switching one filter off.
 *
 * @param {string} key
 * @param {Object} [values] The full URL state. Only read for a money range, whose currency goes too
 *   unless the other money range still needs it.
 * @returns {Object}
 */
export function clearFilter(key, values = {}) {
  if (key === 'active' || key === 'hidden') {
    return showPatch('all');
  }
  // The operator rides along with the technology. Leaving it behind would put a value in the URL
  // that nothing reads and no chip can show, which then quietly reappears the next time somebody
  // picks a technology.
  if (key === 'mtech') {
    return { mtech: NEUTRAL.mtech, [MOBILE_OPERATOR_KEY]: NEUTRAL[MOBILE_OPERATOR_KEY], page: 1 };
  }
  // The same for the dated-only flag: it means nothing without the window it narrows.
  if (key === 'movein') {
    return { movein: NEUTRAL.movein, [MOVE_IN_DATED_KEY]: NEUTRAL[MOVE_IN_DATED_KEY], page: 1 };
  }
  if (RANGE_FILTERS[key] != null) {
    const [lower, upper] = RANGE_FILTERS[key];
    const patch = { [lower]: null, [upper]: null, page: 1 };
    // The same reasoning as the operator above, for the currency: once no price bound is left,
    // nothing reads it.
    const otherMoneyBound = MONEY_RANGES.some((other) => other !== key && hasBound(other, values));
    if (MONEY_RANGES.includes(key) && !otherMoneyBound) {
      patch[CURRENCY_KEY] = NEUTRAL[CURRENCY_KEY];
    }
    return patch;
  }
  return { [key]: NEUTRAL[key], page: 1 };
}

/**
 * The URL patch for switching every filter off. Leaves the search box, the sort and the page size
 * alone: those are not filters, and clearing them is not what the button says.
 *
 * @returns {Object}
 */
export function clearAllFilters() {
  return { ...NEUTRAL, page: 1 };
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** @param {string} value @returns {boolean} Whether it is a real calendar date, `YYYY-MM-DD`. */
function isRealDate(value) {
  if (!ISO_DATE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/**
 * Reads the packed move-in value, `2027-01-01..2027-03-31`, `2027-01-01..` or `..2027-03-31`.
 *
 * @param {string|null|undefined} value
 * @returns {{from: string|null, to: string|null}|null} `null` when it holds no usable date, so a
 *   mangled bookmark filters nothing and counts for nothing - like a commute value that does not parse.
 */
export function parseMoveInWindow(value) {
  if (typeof value !== 'string') return null;
  const [rawFrom = '', rawTo = '', ...rest] = value.split('..');
  if (rest.length > 0 || !value.includes('..')) return null;
  const from = isRealDate(rawFrom) ? rawFrom : null;
  const to = isRealDate(rawTo) ? rawTo : null;
  return from == null && to == null ? null : { from, to };
}

/**
 * The packed value for a window.
 *
 * @param {{from?: string|null, to?: string|null}} window
 * @returns {string|null} `null` when neither end is a real date, which is what clears the filter.
 */
export function formatMoveInWindow({ from = null, to = null } = {}) {
  const f = from != null && isRealDate(from) ? from : '';
  const t = to != null && isRealDate(to) ? to : '';
  return f === '' && t === '' ? null : `${f}..${t}`;
}

/**
 * Turns the combined commute value into the query parameters the API takes.
 *
 * @param {string|null} value - e.g. `transit:30:Work`.
 * @returns {{travelTimeMode: string, travelTimeMaxMinutes: number, travelTimeLabel: string|null}|null}
 *   The label is `null` for a value that names no address, which the server reads as "any of them".
 */
export function toTravelTimeQuery(value) {
  const parsed = parseCommuteFilter(value);
  return parsed == null
    ? null
    : { travelTimeMode: parsed.mode, travelTimeMaxMinutes: parsed.maxMinutes, travelTimeLabel: parsed.label };
}

/**
 * The URL state as the API wants to hear it.
 *
 * Lives here rather than inside the overview because two callers need the identical object: the
 * query that fills the page, and the bulk delete that removes what the page is showing. The whole
 * promise of that button is that it deletes what the user can see, and a second hand-built payload
 * is the one way that promise quietly breaks.
 *
 * @param {Object} values The full URL state, as {@link LISTINGS_URL_STATE} defines it.
 * @returns {{freeTextFilter: string|null, filter: Object}}
 */
export function toListingsQuery(values) {
  // The hidden view and the activity filter are one control wearing two keys - see NEUTRAL above.
  // Sending both would ask for listings that are deleted *and* active, which matches nothing.
  const isHiddenView = values.hidden === true;
  return {
    freeTextFilter: values.q,
    filter: {
      watchListFilter: values.watch,
      minPrice: values.pmin,
      maxPrice: values.pmax,
      minPricePerSqm: values.qmin,
      maxPricePerSqm: values.qmax,
      minSize: values.smin,
      maxSize: values.smax,
      minRooms: values.rmin,
      maxRooms: values.rmax,
      places: values.place,
      // Sent only with a price bound, like the operator with a technology. On its own it would narrow
      // the page to one currency, which is a filter no chip names.
      currencyFilter: hasMoneyBound(values) ? values[CURRENCY_KEY] : null,
      jobNameFilter: values.job,
      activityFilter: isHiddenView ? null : values.active,
      providerFilter: values.provider,
      statusFilter: values.status,
      // The server turns this into a price range from the saved profile; it ignores the
      // filter entirely when there is no profile to derive one from.
      affordabilityFilter: values.afford,
      // Only listings that have actually been routed can satisfy this, which is why the control
      // is offered as an extra filter rather than as the default way to sort the page.
      ...(toTravelTimeQuery(values.commute) ?? {}),
      ...moveInQuery(values),
      saleOwnerCostMax: values.ejmax,
      saleEnergyMin: values.energy,
      saleRelistedOnly: values.relisted,
      salePriceReducedOnly: values.reduced,
      includeExploration: values.explore,
      connectivityMinDown: values.down,
      connectivityFiber: values.fiber,
      connectivityMobileTech: values.mtech,
      // Sent only alongside a technology. On its own the server ignores it anyway, but leaving
      // it out of the request keeps the query string honest about what is being asked.
      connectivityMobileOperator: values.mtech == null ? null : values[MOBILE_OPERATOR_KEY],
      hiddenOnly: isHiddenView ? true : undefined,
    },
  };
}

/**
 * The move-in window as the API takes it. Nothing at all unless the window parses: the flag alone
 * would be a filter that answers a question nobody asked.
 *
 * @param {Object} values The full URL state.
 * @returns {{moveInFrom?: string, moveInTo?: string, moveInDatedOnly?: boolean}}
 */
function moveInQuery(values) {
  const window = parseMoveInWindow(values.movein);
  if (window == null) return {};
  return {
    ...(window.from != null ? { moveInFrom: window.from } : {}),
    ...(window.to != null ? { moveInTo: window.to } : {}),
    ...(values[MOVE_IN_DATED_KEY] === true ? { moveInDatedOnly: true } : {}),
  };
}

/**
 * A range as it reads on a chip: `≥ 120`, `≤ 600,000` or `100 – 150`, each bound written by `format`.
 *
 * @param {Object} values
 * @param {string} key One of {@link RANGE_FILTERS}.
 * @param {(value: number) => string} format
 * @returns {string}
 */
function rangeText(values, key, format) {
  const [lower, upper] = RANGE_FILTERS[key].map((urlKey) => values[urlKey]);
  if (lower != null && upper != null) {
    return `${format(lower)} – ${format(upper)}`;
  }
  return lower != null ? `≥ ${format(lower)}` : `≤ ${format(upper)}`;
}

/**
 * The currency the money ranges are shown in: the one picked, else the one the listings are in.
 *
 * @param {Object} values
 * @param {string[]} [currencies] The currencies of the current selection, the most common first.
 * @returns {string}
 */
export function moneyCurrency(values, currencies = []) {
  return values[CURRENCY_KEY] ?? currencies[0] ?? 'EUR';
}

/**
 * A named list of the filters currently on, ready to render as chips.
 *
 * @param {Object} values The full URL state.
 * @param {Object} context
 * @param {(key: string, vars?: Object) => string} context.t
 * @param {{id: string, name: string}[]} [context.jobs]
 * @param {{id: string, name: string}[]} [context.providers]
 * @param {string} [context.locale] For the dates of the move-in window and the figures of the key facts.
 * @param {string[]} [context.currencies] The currencies of the current selection, for a price bound
 *   that has none of its own.
 * @returns {{key: string, label: string}[]}
 */
export function describeActiveFilters(values, { t, jobs = [], providers = [], locale, currencies = [] }) {
  const named = (list, id) => list.find((entry) => entry.id === id)?.name ?? id;
  const currency = moneyCurrency(values, currencies);
  const money = (value) => formatListingPrice(value, locale, currency);

  const labels = {
    hidden: () => t('listings.filterHidden'),
    active: () => (values.active === true ? t('listings.filterActive') : t('listings.filterInactive')),
    watch: () => (values.watch === true ? t('listings.filterWatched') : t('listings.filterUnwatched')),
    price: () => rangeText(values, 'price', money),
    sqm: () => `${rangeText(values, 'sqm', money)}/m²`,
    size: () => `${rangeText(values, 'size', (value) => formatDecimal(value, locale))} m²`,
    rooms: () =>
      t('listings.filterRoomsValue', { rooms: rangeText(values, 'rooms', (value) => formatDecimal(value, locale)) }),
    place: () => values.place.join(', '),
    status: () =>
      ({
        applied: t('listings.filterStatusApplied'),
        rejected: t('listings.filterStatusRejected'),
        accepted: t('listings.filterStatusAccepted'),
        none: t('listings.filterStatusNone'),
      })[values.status] ?? values.status,
    afford: () =>
      ({
        affordable: t('listings.filterAffordabilityYes'),
        stretch: t('listings.filterAffordabilityStretch'),
        unaffordable: t('listings.filterAffordabilityNo'),
      })[values.afford] ?? values.afford,
    commute: () => describeCommuteFilter(values.commute, t) ?? values.commute,
    movein: () => {
      const window = parseMoveInWindow(values.movein);
      const day = (iso) =>
        new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
      if (window == null) return values.movein;
      if (window.from != null && window.to != null) {
        return t('listings.filterMoveInChipRange', { from: day(window.from), to: day(window.to) });
      }
      return window.from != null
        ? t('listings.filterMoveInChipFrom', { from: day(window.from) })
        : t('listings.filterMoveInChipTo', { to: day(window.to) });
    },
    ejmax: () => t('listings.filterOwnerCostChip', { amount: formatListingPrice(values.ejmax, locale, 'DKK') }),
    energy: () => t('listings.filterEnergyChip', { label: values.energy }),
    relisted: () => t('listings.filterRelistedOnly'),
    reduced: () => t('listings.filterReducedOnly'),
    explore: () => t('listings.filterExplore'),
    down: () => t('listings.filterDownstreamOption', { mbit: values.down }),
    fiber: () => t('listings.filterFiberOnly'),
    mtech: () => {
      const technology = t(`connectivity.tech.${values.mtech}`);
      const operator = values[MOBILE_OPERATOR_KEY];
      return operator == null
        ? technology
        : t('listings.filterMobileWithOperator', {
            technology,
            operator: t(`connectivity.operator.${operator}`),
          });
    },
    provider: () => named(providers, values.provider),
    job: () => named(jobs, values.job),
  };

  return FILTER_KEYS.filter((key) => isActiveFilter(key, values)).map((key) => ({
    key,
    label: labels[key](),
  }));
}
/**
 * One of the filters offered as a chip above the listings, so the ones people reach for daily are
 * a click away instead of inside the drawer.
 *
 * @typedef {Object} QuickFilter
 * @property {string} id
 * @property {string} key The URL key it sets, which is also the key of the chip it stands in for.
 * @property {string} labelKey Translation key of its label.
 * @property {(values: Object) => boolean} isOn Whether the page is filtered this way right now.
 * @property {(values: Object) => Object} toggle The URL patch for switching it on or off.
 */

/**
 * The quick filters, in the order they are shown.
 *
 * Every one of them is a filter the drawer already has; a chip only sets the same URL value. The
 * two activity chips and the two status chips each share a key, so lighting one switches its
 * sibling off rather than asking for listings that are active and inactive at once.
 *
 * @type {QuickFilter[]}
 */
export const QUICK_FILTERS = [
  {
    id: 'active',
    key: 'active',
    labelKey: 'listings.filterActive',
    isOn: (values) => values.hidden !== true && values.active === true,
    toggle: (values) => showPatch(values.hidden !== true && values.active === true ? 'all' : 'true'),
  },
  {
    id: 'watch',
    key: 'watch',
    labelKey: 'nav.watchlist',
    isOn: (values) => values.watch === true,
    toggle: (values) => ({ watch: values.watch === true ? null : true, page: 1 }),
  },
  {
    id: 'applied',
    key: 'status',
    labelKey: 'listings.filterStatusApplied',
    isOn: (values) => values.status === 'applied',
    toggle: (values) => ({ status: values.status === 'applied' ? null : 'applied', page: 1 }),
  },
  {
    id: 'noStatus',
    key: 'status',
    labelKey: 'listings.filterStatusNone',
    isOn: (values) => values.status === 'none',
    toggle: (values) => ({ status: values.status === 'none' ? null : 'none', page: 1 }),
  },
  {
    id: 'inactive',
    key: 'active',
    labelKey: 'listings.filterInactive',
    isOn: (values) => values.hidden !== true && values.active === false,
    toggle: (values) => showPatch(values.hidden !== true && values.active === false ? 'all' : 'false'),
  },
];

/**
 * The filter keys a lit quick chip already shows, so the row of removable chips can leave them out
 * instead of naming the same filter twice.
 *
 * @param {Object} values The full URL state.
 * @returns {Set<string>}
 */
export function quickFilterKeys(values) {
  return new Set(QUICK_FILTERS.filter((filter) => filter.isOn(values)).map((filter) => filter.key));
}

/**
 * Restricts the available providers to those for which results exist (or are configured
 * in the user's jobs), so the filter dropdown only contains relevant providers.
 *
 * If `availableProviders` (from listing search results) is provided and non-empty,
 * it narrows to providers present in those results. Otherwise, it falls back to
 * providers configured across the user's jobs (or the selected job).
 *
 * When no jobs are configured yet or no providers can be derived, all providers are
 * preserved as a fallback. A currently active provider filter is always preserved.
 *
 * @param {{id: string, name: string}[]} [providers]
 * @param {Array<{id: string, name?: string, provider?: Array<{id?: string, name?: string}>}>} [jobs]
 * @param {string|null} [selectedJobId]
 * @param {string|null} [currentProviderId]
 * @param {string[]|null} [availableProviders] Distinct provider IDs that have results
 * @returns {{id: string, name: string}[]}
 */
export function filterConfiguredProviders(
  providers = [],
  jobs = [],
  selectedJobId = null,
  currentProviderId = null,
  availableProviders = null,
) {
  if (!Array.isArray(providers) || providers.length === 0) {
    return [];
  }

  // 1. If concrete result providers from listings exist, prioritize them
  if (Array.isArray(availableProviders) && availableProviders.length > 0) {
    const resultProviderIds = new Set(availableProviders);
    return providers.filter(
      (provider) => resultProviderIds.has(provider.id) || (currentProviderId && provider.id === currentProviderId),
    );
  }

  // 2. Otherwise fall back to job configurations
  if (!Array.isArray(jobs) || jobs.length === 0) {
    return providers;
  }

  const relevantJobs = selectedJobId ? jobs.filter((j) => j?.id === selectedJobId || j?.name === selectedJobId) : jobs;

  const targetJobs = relevantJobs.length > 0 ? relevantJobs : jobs;

  const configuredProviderIds = new Set();
  for (const job of targetJobs) {
    if (Array.isArray(job?.provider)) {
      for (const p of job.provider) {
        const id = p?.id || p?.name;
        if (id) {
          configuredProviderIds.add(id);
        }
      }
    }
  }

  if (configuredProviderIds.size === 0) {
    return providers;
  }

  return providers.filter(
    (provider) => configuredProviderIds.has(provider.id) || (currentProviderId && provider.id === currentProviderId),
  );
}

/**
 * The URL parameters that make up the filters, which both views share.
 *
 * Not the search text, the page or the sort (the overview's own), nor the popup or basemap (the
 * map's): only what a person would expect to still be on after switching between the two.
 *
 * @type {string[]}
 */
export const SHARED_FILTER_PARAMS = [...Object.keys(FILTER_URL_STATE)];

/**
 * The address to open the other view at, with the filters of this one.
 *
 * The overview and the map filter by the same things now, so switching between them should not
 * throw away what was narrowed. Only the filter parameters travel (see {@link SHARED_FILTER_PARAMS}),
 * and only between these two views.
 *
 * @param {string} search The current query string, with or without the `?`.
 * @param {string} target The destination path.
 * @returns {string} The path, with `?...` when there is anything to carry.
 */
export function carryFilters(search, target) {
  const from = new URLSearchParams(search);
  const carried = new URLSearchParams();
  for (const key of SHARED_FILTER_PARAMS) {
    if (from.has(key)) carried.set(key, from.get(key));
  }
  const text = carried.toString();
  return text === '' ? target : `${target}?${text}`;
}
