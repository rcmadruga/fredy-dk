/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { xhrGet } from '../xhr.js';

/**
 * @typedef {Object} SchoolStat
 * @property {string} id
 * @property {string} name
 * @property {number} lat
 * @property {number} lng
 * @property {string|null} schoolType - The institution register's category, in Danish.
 * @property {boolean} isSpecialSchool - A special school or special-education offer in its own right.
 * @property {number|null} inclusionPct - Share of pupils taught in ordinary classes.
 * @property {number|null} specialClassPct - Share taught in separate special classes.
 * @property {number|null} pupils
 * @property {number|null} gradeAverage - 9th-grade exam average; null for schools without one.
 * @property {string|null} schoolYear - School year of the inclusion figures.
 * @property {string|null} gradeYear - School year of the grade average.
 * @property {string|null} address
 * @property {string|null} website
 */

/**
 * @typedef {Object} GroceryStore
 * @property {string} id
 * @property {string} name
 * @property {string|null} brand
 * @property {string} chain - A chain group id, see `groceryFilters.js`.
 * @property {number} lat
 * @property {number} lng
 */

/**
 * @typedef {Object} JobPosting One dot on the jobs map: an advert at one place.
 * @property {string} id
 * @property {string} title
 * @property {string} employer
 * @property {string|null} url - The advert on Jobindex.
 * @property {string|null} lastDate - Application deadline, `YYYY-MM-DD`.
 * @property {'exact'|'kitchen'} tier
 * @property {string} kommuneCode
 * @property {string} kommuneName
 * @property {number} lat
 * @property {number} lng
 * @property {boolean} approximate - A postcode's or a town's centre rather than the workplace.
 * @property {string[]} alsoIn - Other kommuner the same advert lists.
 */

/**
 * Fetches the Denmark tax choropleth: one GeoJSON feature per kommune, carrying `kommuneskatPct` and
 * `grundskyldPromille` in its properties.
 *
 * @returns {Promise<{type: 'FeatureCollection', features: Array<Object>, attribution: string[]}>}
 */
export async function fetchTaxChoropleth() {
  const { json } = await xhrGet('/api/regional-data/dk/tax');
  return json;
}

/**
 * Fetches Denmark's school grade/inclusion layer.
 *
 * Always resolves - never throws for "no API key configured" - because that is an expected,
 * documented state (see `UDDANNELSESSTATISTIK_API_KEY_ENV` server-side) rather than a failure the
 * map should show an error for.
 *
 * @returns {Promise<{available: boolean, schools: SchoolStat[], attribution: string[]}>}
 */
export async function fetchSchoolLayer() {
  const { json } = await xhrGet('/api/regional-data/dk/schools');
  return json;
}

/**
 * Fetches every supermarket in Denmark.
 *
 * The first request after the server's cache went cold waits on one national OpenStreetMap query, so
 * this can take the better part of a minute; later ones are served from disk.
 *
 * @returns {Promise<{available: boolean, failed: boolean, stores: GroceryStore[], attribution: string[]}>}
 */
export async function fetchGroceryLayer() {
  const { json } = await xhrGet('/api/regional-data/dk/groceries');
  return json;
}

/**
 * Fetches where the jobs are: a count per kommune (a GeoJSON feature per kommune, with `count`) and a
 * dot per advert and place.
 *
 * The server reads Jobindex at most every two weeks and keeps the result, so this is cheap except for
 * the first request after that, which can take about a minute.
 *
 * @returns {Promise<{available: boolean, failed: boolean, fetchedAt: number|null, total: number, postings: JobPosting[], choropleth: {type: 'FeatureCollection', features: Array<Object>}, attribution: string[]}>}
 */
export async function fetchJobsLayer() {
  const { json } = await xhrGet('/api/regional-data/dk/jobs');
  return json;
}

/**
 * The boundaries of the named kommunes and the points to write their names at.
 *
 * @param {string} names `|`-joined, as the page URL writes them.
 * @returns {Promise<{outlines: Object, labels: Object, attribution: string}>}
 */
export async function fetchKommuneOutlines(names) {
  const { json } = await xhrGet(`/api/regional-data/dk/kommuner?names=${encodeURIComponent(names)}`);
  return json;
}
