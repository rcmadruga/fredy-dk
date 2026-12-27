/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { sendFailure } from '../../services/serviceResult.js';
import { acceptProposal, dismissProposal } from '../../services/roulette/applyProposal.js';
import { draftJobs } from '../../services/roulette/llm/jobDraft.js';
import { getLlmSettings } from '../../services/roulette/llm/ollamaClient.js';
import {
  getDisagreements,
  getNextCard,
  getRouletteCounts,
  getSuggestions,
  rateListing,
  undoRating,
} from '../../services/roulette/rouletteService.js';

/** How many put-aside listings a request may name. */
const MAX_SKIPPED = 200;

const STATUSES = ['pending', 'accepted', 'dismissed'];

/**
 * The roulette of the signed-in user: the next card, their ratings, and the suggestions made from them.
 *
 * Mounted behind `authHook` under `/api/roulette`. Every route acts as that user and nobody else, admins
 * included: a rating is somebody's own opinion.
 *
 * @param {import('fastify').FastifyInstance} fastify
 */
export default async function roulettePlugin(fastify) {
  /** `skip` is a comma-separated list of listing ids. */
  fastify.get('/next', async (request) => {
    const { jobId, skip } = request.query;
    return getNextCard(request.session.currentUser, {
      jobId: typeof jobId === 'string' && jobId !== '' ? jobId : undefined,
      skip: typeof skip === 'string' ? skip.split(',').slice(-MAX_SKIPPED) : [],
    });
  });

  fastify.get('/counts', async (request) => getRouletteCounts(request.session.currentUser));

  fastify.get('/disagreements', async (request) => getDisagreements(request.session.currentUser));

  fastify.post('/ratings', async (request, reply) => {
    const result = await rateListing(request.session.currentUser, request.body ?? {});
    return result.ok ? { ok: true } : sendFailure(reply, result);
  });

  fastify.delete('/ratings/:listingId', async (request, reply) => {
    const result = await undoRating(request.session.currentUser, request.params.listingId);
    return result.ok ? { ok: true } : sendFailure(reply, result);
  });

  /** `llm` says whether the page can offer to ask the local LLM for a job. */
  fastify.get('/proposals', async (request, reply) => {
    const { status = 'pending' } = request.query;
    if (!STATUSES.includes(status)) return reply.code(400).send({ error: 'Unknown status.' });
    return {
      proposals: await getSuggestions(request.session.currentUser, status),
      llm: (await getLlmSettings()) != null,
    };
  });

  fastify.post('/proposals/:id/accept', async (request, reply) => {
    const result = await acceptProposal(request.currentUser, request.params.id);
    return result.ok ? result : sendFailure(reply, result);
  });

  fastify.post('/proposals/:id/dismiss', async (request, reply) => {
    const result = await dismissProposal(request.currentUser, request.params.id);
    return result.ok ? result : sendFailure(reply, result);
  });

  fastify.post('/draft-job', async (request, reply) => {
    const result = await draftJobs(request.session.currentUser);
    return result.ok ? result : sendFailure(reply, result);
  });
}
