/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import { getJob } from '../storage/jobStorage.js';
import { getOutsideListings, setOutsideFilter } from '../storage/listingsStorage.js';
import { areaBreach, distanceToPolygonsKm, parseBreaches, specBreaches } from '../../utils/exploreMargin.js';
import logger from '../logger.js';

/**
 * Listings kept just outside a job's filters, judged again when something moved: their price, or the
 * filters themselves. One that is inside now becomes an ordinary listing of the job.
 *
 * Only this direction. A listing found inside the filters is never marked later, as a price rise or a
 * tightened filter has never taken a listing out of the overview.
 */

/**
 * @param {Object} listing Row with price, size, rooms and coordinates.
 * @param {{specFilter?: Object|null, spatialFilter?: Object|null}} job
 * @returns {import('../../utils/exploreMargin.js').Breach[]}
 */
function breachesOf(listing, job) {
  const breaches = specBreaches(listing, job.specFilter);
  const polygons = job.spatialFilter?.features?.filter((feature) => feature.geometry?.type === 'Polygon') ?? [];
  if (polygons.length === 0 || listing.latitude == null || listing.longitude == null) return breaches;
  const point = [listing.longitude, listing.latitude];
  if (polygons.some((polygon) => booleanPointInPolygon(point, polygon))) return breaches;
  return [...breaches, areaBreach(distanceToPolygonsKm(...point, polygons))];
}

/**
 * Judge one listing again after its price changed.
 *
 * The rows the price paths carry have no coordinates, so an area breach already stored is kept.
 *
 * @param {Object} listing The row with its new price, `job_id` and `outside_filter`.
 * @returns {Promise<boolean>} Whether it is still outside.
 */
export async function reviewOutsideListing(listing) {
  const job = await getJob(listing.job_id);
  const area = (parseBreaches(listing.outside_filter) ?? []).filter((breach) => breach.limit === 'area');
  const breaches = [...specBreaches(listing, job?.specFilter), ...area];
  await setOutsideFilter(listing.id, breaches);
  return breaches.length > 0;
}

/**
 * Judge every listing a job keeps outside its filters again, after the filters changed.
 *
 * Best effort: the job is saved by then, and a listing left marked is only missing from the overview.
 *
 * @param {{id: string, specFilter?: Object|null, spatialFilter?: Object|null}} job The job as it is now.
 * @returns {Promise<void>}
 */
export async function reviewOutsideListings(job) {
  try {
    for (const listing of await getOutsideListings(job.id)) {
      const breaches = breachesOf(listing, job);
      if (JSON.stringify(breaches) !== listing.outside_filter) await setOutsideFilter(listing.id, breaches);
    }
  } catch (error) {
    logger.warn(`Could not check the listings outside the filters of job '${job.id}' again`, error);
  }
}
