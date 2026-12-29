/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import {
  getTaxChoropleth,
  getSchoolLayer,
  getGroceryLayer,
  getJobsLayer,
} from '../../services/regionalData/regionalDataService.js';
import { getGeoAttribution, kommuneOutlines } from '../../services/geo/denmarkGeo.js';
import { toKommunes } from '../listingFilterQuery.js';
import logger from '../../services/logger.js';

/**
 * Denmark-only regional data for the map's optional overlays: a kommune tax choropleth and school
 * markers, a supermarket layer and a jobs layer. All routes always answer 200 - the underlying service degrades to empty data rather than
 * throwing (see `regionalDataService.js`) - so a struggling upstream or a missing school API key
 * shows as "nothing to draw" instead of an error banner over the whole map.
 *
 * @param {import('fastify').FastifyInstance} fastify
 */
export default async function regionalDataPlugin(fastify) {
  // Bundled data, no upstream to fail: `?names=Aarhus|Odense`.
  fastify.get('/dk/kommuner', async (request) => ({
    ...kommuneOutlines(toKommunes(request.query?.names) ?? []),
    attribution: getGeoAttribution(),
  }));

  fastify.get('/dk/tax', async (request, reply) => {
    try {
      return await getTaxChoropleth();
    } catch (error) {
      logger.error('Error building the Denmark tax choropleth', error);
      return reply.code(502).send({ error: 'Regional tax data unavailable' });
    }
  });

  fastify.get('/dk/schools', async (request, reply) => {
    try {
      return await getSchoolLayer();
    } catch (error) {
      logger.error('Error fetching Denmark school statistics', error);
      return reply.code(502).send({ error: 'Regional school data unavailable' });
    }
  });

  fastify.get('/dk/groceries', async (request, reply) => {
    try {
      return await getGroceryLayer();
    } catch (error) {
      logger.error('Error fetching the Danish supermarkets', error);
      return reply.code(502).send({ error: 'Supermarket data unavailable' });
    }
  });

  fastify.get('/dk/jobs', async (request, reply) => {
    try {
      return await getJobsLayer();
    } catch (error) {
      logger.error('Error building the Danish jobs layer', error);
      return reply.code(502).send({ error: 'Job data unavailable' });
    }
  });
}
