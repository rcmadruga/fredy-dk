/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import db from '../storage/db.js';
import { getJob, updateJobFilters } from '../storage/jobStorage.js';
import { upsertSettings } from '../storage/settingsStorage.js';
import { reviewOutsideListings } from '../listings/outsideFilter.js';
import { demoJobRefusal, saveJob, toChannelRefs } from '../jobs/jobService.js';
import { canUseChannel } from '../security/channelAccess.js';
import { getChannel } from '../storage/configuredAdapterStorage.js';
import { mergeScoreConfig, validateScoreConfig } from '../score/config.js';
import { fail } from '../serviceResult.js';
import { learnFromJob } from './learner/index.js';
import { getScorePreferences, saveScorePreferences } from './preferencesStorage.js';
import { closeProposal, getProposal } from './proposalStorage.js';
import { CUSTOM_REASONS_SETTING, getCustomReasons } from './reasons.js';
import { getRouletteJobs } from './rouletteService.js';

/**
 * Answering a suggestion. The only module of the roulette that changes a job or a score, and only
 * because a person accepted it.
 *
 * A suggestion about a job's limits may be accepted by everyone the job is shared with, not only its
 * owner: the limits are the household's, and so are the ratings behind the suggestion.
 *
 * @typedef {import('../serviceResult.js').ServiceFailure} ServiceFailure
 * @typedef {import('./proposalStorage.js').Proposal} Proposal
 */

/** Ends the transaction and carries the refusal out of it. */
class Refused extends Error {
  /** @param {ServiceFailure} failure */
  constructor(failure) {
    super(failure.error);
    this.failure = failure;
  }
}

const STALE = 'The job has changed since this was suggested.';

/**
 * @param {string} userId
 * @param {string} id
 * @returns {Promise<ServiceFailure|{ok: true, proposal: Proposal}>} Not found also for one that is somebody else's.
 */
async function findAnswerable(userId, id) {
  const proposal = await getProposal(id);
  const jobs = await getRouletteJobs(userId);
  const visible =
    proposal != null &&
    (proposal.userId === userId || proposal.userId == null) &&
    (proposal.jobId == null ? proposal.userId === userId : jobs.some((job) => job.id === proposal.jobId));
  if (!visible) return fail('notFound', 'Suggestion not found.');
  if (proposal.status !== 'pending') return fail('conflict', 'This suggestion was already answered.');
  return { ok: true, proposal };
}

/** Whether every limit still is what the suggestion says it is. */
function limitsUnchanged(job, changes) {
  const { specFilter, commuteFilter } = job;
  return changes.every(({ key, from, label }) => {
    const current = key === 'commute' ? commuteFilter?.limits?.[label] : specFilter?.[key];
    return Number(current ?? 0) === Number(from ?? 0);
  });
}

/**
 * Carry out one kind of suggestion each. Each may return what the answer should mention.
 *
 * @type {Record<string, (proposal: Proposal, user: {id: string, isAdmin?: boolean}) => Promise<Object|void>>}
 */
const APPLY = {
  score_target: applyScore,
  score_weight: applyScore,

  async filter({ jobId, diff }, user) {
    const job = await getJob(jobId);
    const demo = await demoJobRefusal(user, job, 'Sorry, but you cannot change our Demo Job ;)');
    if (demo) throw new Refused(demo);
    if (!limitsUnchanged(job, diff.changes)) throw new Refused(fail('conflict', STALE));
    const { specFilter, commuteLimits } = diff.set;
    await updateJobFilters(jobId, {
      ...(specFilter ? { specFilter: { ...job.specFilter, ...specFilter } } : {}),
      ...(commuteLimits
        ? { commuteFilter: { ...job.commuteFilter, limits: { ...job.commuteFilter.limits, ...commuteLimits } } }
        : {}),
    });
  },

  async excluded_location({ jobId, diff }, user) {
    const job = await getJob(jobId);
    const demo = await demoJobRefusal(user, job, 'Sorry, but you cannot change our Demo Job ;)');
    if (demo) throw new Refused(demo);
    await updateJobFilters(jobId, {
      excludedLocations: [...(job.excludedLocations ?? []), ...diff.set.excludedLocations],
    });
  },

  async new_job({ jobId, diff }, user) {
    const base = await getJob(jobId);
    const { name, specFilter } = diff.set.newJob;
    // A channel of its owner's may not be this person's to send through. The job form asks for another.
    const channels = await Promise.all(toChannelRefs(base.notificationAdapter).map((id) => getChannel(id)));
    // Switched off, so nothing searches or notifies before its owner has looked at it.
    const saved = await saveJob(user, {
      name,
      enabled: false,
      provider: base.provider,
      notificationAdapter: channels
        .filter((channel) => channel != null && canUseChannel(user, channel))
        .map((channel) => channel.id),
      blacklist: base.blacklist,
      excludedLocations: base.excludedLocations,
      shareWithUsers: [...new Set([base.userId, ...(base.shared_with_user ?? [])])].filter((id) => id !== user.id),
      specFilter,
      spatialFilter: base.spatialFilter,
      commuteFilter: base.commuteFilter,
      scoreConfig: base.scoreConfig,
      marketFilter: base.marketFilter,
      priceChangeThreshold: base.priceChangeThreshold,
      paging: base.paging,
      exploreMargin: base.exploreMargin,
      dealType: base.dealType,
    });
    if (!saved.ok) throw new Refused(saved);
    return { jobId: saved.jobId };
  },

  async reason_chip({ userId, diff }) {
    const reasons = new Set([...(await getCustomReasons(userId)), diff.set.reason]);
    await upsertSettings({ [CUSTOM_REASONS_SETTING]: [...reasons] }, userId);
  },
};

/** Both kinds lay their part over what the person accepted before. */
async function applyScore({ userId, jobId, diff }) {
  const stored = (await getScorePreferences(userId, [jobId])).get(jobId) ?? null;
  const { config, errors } = validateScoreConfig(mergeScoreConfig(stored, diff.set));
  if (errors.length > 0) throw new Refused(fail('invalid', errors.join('; ')));
  await saveScorePreferences(userId, jobId, config);
}

/**
 * Accept a suggestion and carry it out.
 *
 * @param {{id: string, isAdmin?: boolean}} user
 * @param {string} id
 * @returns {Promise<ServiceFailure|{ok: true, jobId?: string}>} `jobId` is the job it created, if it did.
 */
export async function acceptProposal(user, id) {
  const found = await findAnswerable(user.id, id);
  if (!found.ok) return found;
  const { proposal } = found;
  let result;
  try {
    result = await db.withTransaction(async () => {
      // First, so that of two people accepting at once only one changes anything.
      if (!(await closeProposal(id, 'accepted', user.id))) {
        throw new Refused(fail('conflict', 'This suggestion was already answered.'));
      }
      return await APPLY[proposal.kind](proposal, user);
    });
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    // Out of date: what the ratings say about the job as it is now takes its place.
    if (error.failure.error === STALE) {
      await closeProposal(id, 'superseded');
      await learnFromJob(proposal.jobId);
    }
    return error.failure;
  }
  if (proposal.kind === 'filter') await reviewOutsideListings(await getJob(proposal.jobId));
  if (proposal.jobId != null) await learnFromJob(proposal.jobId);
  return { ok: true, ...result };
}

/**
 * @param {{id: string}} user
 * @param {string} id
 * @returns {Promise<ServiceFailure|{ok: true}>}
 */
export async function dismissProposal(user, id) {
  const found = await findAnswerable(user.id, id);
  if (!found.ok) return found;
  if (!(await closeProposal(id, 'dismissed', user.id))) {
    return fail('conflict', 'This suggestion was already answered.');
  }
  return { ok: true };
}
