/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * How far outside its filters a job keeps listings for the roulette, and the arithmetic of missing a
 * limit. Pure functions: the pipeline, the re-check after a price or filter change and the card all
 * have to agree on what "7 % over the max price" means.
 *
 * @typedef {Object} ExploreMargin
 * @property {number} [price] Share over the max price, e.g. 0.15.
 * @property {number} [size] Share under the min size.
 * @property {number} [areaKm] Kilometres from the edge of the drawn area.
 *
 * @typedef {Object} Breach One limit a listing misses.
 * @property {'maxPrice'|'minSize'|'minRooms'|'area'|'commute'} limit
 * @property {number|null} bound The limit; null for the drawn area, which is no number.
 * @property {number} value What the listing has. Kilometres outside for the area.
 * @property {number} by How far off, as a share. For the area, the distance against {@link MAX_AREA_KM},
 *   scaled so the far edge compares with the largest price margin.
 */

/** The largest share a job may look past its price or size limit: every such listing costs a detail fetch and a geocode. */
export const MAX_MARGIN = 0.25;

/** The furthest a job may look past its drawn area, in kilometres. */
export const MAX_AREA_KM = 5;

const EARTH_KM_PER_DEGREE = 111.32;

/**
 * @param {unknown} value
 * @param {number} max
 * @returns {number|null}
 */
function bounded(value, max) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.min(n, max) : null;
}

/**
 * A margin as it is stored: bounded, and `null` when it would keep nothing.
 *
 * @param {unknown} raw
 * @returns {ExploreMargin|null}
 */
export function normalizeExploreMargin(raw) {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const margin = {
    price: bounded(raw.price, MAX_MARGIN),
    size: bounded(raw.size, MAX_MARGIN),
    areaKm: bounded(raw.areaKm, MAX_AREA_KM),
  };
  const kept = Object.fromEntries(Object.entries(margin).filter(([, value]) => value != null));
  return Object.keys(kept).length > 0 ? kept : null;
}

const round3 = (n) => Math.round(n * 1000) / 1000;

/**
 * The price, size and rooms limits a listing misses. A figure the advert does not state misses nothing,
 * which is how the spec filter has always read it.
 *
 * @param {{price?: any, size?: any, rooms?: any}} listing
 * @param {{maxPrice?: number, minSize?: number, minRooms?: number}|null|undefined} specFilter
 * @returns {Breach[]}
 */
export function specBreaches(listing, specFilter) {
  const { maxPrice, minSize, minRooms } = specFilter ?? {};
  /** @type {Breach[]} */
  const breaches = [];
  const check = (limit, bound, raw, misses) => {
    if (!bound || raw == null) return;
    const value = Number(raw);
    if (!misses(value, bound)) return;
    breaches.push({ limit, bound, value, by: round3(Math.abs(value - bound) / bound) });
  };
  check('maxPrice', maxPrice, listing?.price, (value, bound) => value > bound);
  check('minSize', minSize, listing?.size, (value, bound) => value < bound);
  check('minRooms', minRooms, listing?.rooms, (value, bound) => value < bound);
  return breaches;
}

/** The margin key that covers each limit. A limit without one, the rooms, has no margin. */
const MARGIN_OF = { maxPrice: 'price', minSize: 'size' };

/**
 * Whether a margin covers every one of these spec limits.
 *
 * @param {Breach[]} breaches
 * @param {ExploreMargin|null} margin
 * @returns {boolean}
 */
export function withinMargin(breaches, margin) {
  return breaches.every(({ limit, bound, value }) => {
    const share = margin?.[MARGIN_OF[limit]];
    // The unrounded figure: the stored `by` is for reading.
    return share != null && Math.abs(value - bound) / bound <= share + 1e-9;
  });
}

/**
 * Kilometres from a point to the segment between two others, on a plane laid through the point. Good
 * to well under a percent at the few kilometres this is asked about.
 *
 * @param {[number, number]} point `[lng, lat]`
 * @param {[number, number]} a
 * @param {[number, number]} b
 * @returns {number}
 */
function distanceToSegmentKm(point, a, b) {
  const lngScale = EARTH_KM_PER_DEGREE * Math.cos((point[1] * Math.PI) / 180);
  const [ax, ay] = [(a[0] - point[0]) * lngScale, (a[1] - point[1]) * EARTH_KM_PER_DEGREE];
  const [bx, by] = [(b[0] - point[0]) * lngScale, (b[1] - point[1]) * EARTH_KM_PER_DEGREE];
  const [dx, dy] = [bx - ax, by - ay];
  const length = dx * dx + dy * dy;
  const along = length === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length));
  return Math.hypot(ax + along * dx, ay + along * dy);
}

/**
 * Kilometres from a point outside every polygon to the nearest edge of one.
 *
 * @param {number} longitude
 * @param {number} latitude
 * @param {Array<{geometry: {coordinates: Array<Array<[number, number]>>}}>} polygons
 * @returns {number} `Infinity` without any edge.
 */
export function distanceToPolygonsKm(longitude, latitude, polygons) {
  let nearest = Infinity;
  for (const polygon of polygons ?? []) {
    for (const ring of polygon?.geometry?.coordinates ?? []) {
      for (let i = 1; i < ring.length; i++) {
        nearest = Math.min(nearest, distanceToSegmentKm([longitude, latitude], ring[i - 1], ring[i]));
      }
    }
  }
  return nearest;
}

/**
 * The breach of a listing lying `km` outside the drawn area.
 *
 * @param {number} km
 * @returns {Breach}
 */
export function areaBreach(km) {
  return { limit: 'area', bound: null, value: Math.round(km * 10) / 10, by: round3((km / MAX_AREA_KM) * MAX_MARGIN) };
}

/**
 * What was stored in `outside_filter`, as breaches.
 *
 * @param {unknown} raw JSON text, or the parsed value.
 * @returns {Breach[]|null} `null` for a listing inside its job's filters.
 */
export function parseBreaches(raw) {
  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(value)) return null;
  const breaches = value.filter((entry) => typeof entry?.limit === 'string' && Number.isFinite(entry.by));
  return breaches.length > 0 ? breaches : null;
}
