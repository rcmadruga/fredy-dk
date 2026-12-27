/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { getJob } from '../../storage/jobStorage.js';
import { getAddresses, getUserSettings } from '../../storage/settingsStorage.js';
import { mergeScoreConfig, readScoreConfig } from '../../score/config.js';
import { resolveCommuteLabel } from '../../score/metrics/work.js';
import logger from '../../logger.js';
import { getFeedbackForJobs } from '../feedbackStorage.js';
import { getScorePreferences } from '../preferencesStorage.js';
import { closeProposal, getProposalsOfJob, offerProposal } from '../proposalStorage.js';
import { limitProposals } from './exploration.js';
import { weightProposalFromVerdicts } from './regression.js';
import { placeProposals, scoreProposals } from './rules.js';

/**
 * Everything the ratings of a job speak for right now.
 *
 * @param {Object} job As `getJob` returns it.
 * @param {import('../proposalStorage.js').Proposal[]} earlier
 * @returns {Promise<import('../proposalStorage.js').Draft[]>}
 */
async function proposalsFor(job, earlier) {
  const members = [...new Set([job.userId, ...(job.shared_with_user ?? [])])];
  const rows = (await getFeedbackForJobs([job.id])).filter((row) => members.includes(row.userId));
  const jobConfig = readScoreConfig(job.scoreConfig);

  const drafts = [];
  for (const userId of members) {
    const own = rows.filter((row) => row.userId === userId);
    if (own.length === 0) continue;
    const overlay = (await getScorePreferences(userId, [job.id])).get(job.id);
    const config = mergeScoreConfig(jobConfig, readScoreConfig(overlay));
    const acceptedAt = new Map();
    for (const { userId: owner, status, target, decidedAt } of earlier) {
      if (owner !== userId || status !== 'accepted') continue;
      acceptedAt.set(target, Math.max(decidedAt, acceptedAt.get(target) ?? 0));
    }
    const shared = { rows: own, config, userId, jobId: job.id };
    drafts.push(...scoreProposals({ ...shared, acceptedAt }));
    const weights = weightProposalFromVerdicts({ ...shared, jobConfig });
    if (weights != null) drafts.push(weights);
  }

  const commuteLabel = resolveCommuteLabel(
    jobConfig,
    job.commuteFilter,
    getAddresses(await getUserSettings(job.userId)),
  );
  return [...drafts, ...limitProposals({ rows, job, commuteLabel }), ...placeProposals({ rows, job })];
}

/**
 * Look at a job's ratings again and bring its pending suggestions in line with them. One whose evidence
 * is gone, because a verdict was taken back or the job was changed by hand, goes too.
 *
 * Runs after every rating and never fails it: the rating is stored by then.
 *
 * @param {string} jobId
 * @returns {Promise<void>}
 */
export async function learnFromJob(jobId) {
  try {
    const job = await getJob(jobId);
    if (job == null) return;
    const earlier = await getProposalsOfJob(jobId);
    const drafts = await proposalsFor(job, earlier);
    for (const draft of drafts) await offerProposal(draft, earlier);
    for (const proposal of earlier) {
      if (proposal.status !== 'pending' || proposal.source === 'llm') continue;
      const stillSpokenFor = drafts.some(
        (draft) => draft.userId === proposal.userId && draft.target === proposal.target,
      );
      if (!stillSpokenFor) await closeProposal(proposal.id, 'superseded');
    }
  } catch (error) {
    logger.error(`Roulette: could not learn from the ratings of job '${jobId}'`, error);
  }
}
