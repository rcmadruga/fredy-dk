/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { nanoid } from 'nanoid';
import db from '../storage/db.js';
import { fromJson, toJson } from '../../utils.js';

/**
 * Suggestions the learner made, and what was answered.
 *
 * @typedef {'score_target'|'score_weight'|'filter'|'excluded_location'|'new_job'|'reason_chip'} ProposalKind
 *
 * @typedef {Object} ProposalChange One line of the before and after a card shows.
 * @property {'target'|'group'|'metric'|'limit'|'place'|'job'|'reason'} type
 * @property {string} key What changes: a metric key, a group, a limit, a place.
 * @property {string} [unit] Of `from` and `to`, as the metrics name them, or `money`.
 * @property {string} [currency] For `money`.
 * @property {string} [label] The address a commute limit is about.
 * @property {'ideal'|'worst'} [field] Which end of a target.
 * @property {number|string|null} from
 * @property {number|string} to
 *
 * @typedef {Object} Draft What the learner hands over.
 * @property {string|null} userId Whose score it is about; null for something the household shares.
 * @property {string|null} jobId
 * @property {ProposalKind} kind
 * @property {string} target Names what it would change. One pending proposal per target.
 * @property {{changes: ProposalChange[], set: Object}} diff `changes` is for reading, `set` is what accepting applies.
 * @property {Object} evidence `count` is how many ratings carry it: a dismissed proposal returns once that doubled.
 * @property {string|null} [rationale] The LLM's words. The rules and the regression leave it to the evidence.
 * @property {'rules'|'regression'|'llm'} source
 *
 * @typedef {Draft & {id: string, status: 'pending'|'accepted'|'dismissed'|'superseded', createdAt: number, decidedAt: number|null, decidedBy: string|null}} Proposal
 */

const COLUMNS = `id, user_id, job_id, kind, target, diff, evidence, rationale, source, status, created_at, decided_at, decided_by`;

/** @returns {Proposal} */
const toProposal = (row) => ({
  id: row.id,
  userId: row.user_id,
  jobId: row.job_id,
  kind: row.kind,
  target: row.target,
  diff: fromJson(row.diff, { changes: [], set: {} }),
  evidence: fromJson(row.evidence, {}),
  rationale: row.rationale,
  source: row.source,
  status: row.status,
  createdAt: Number(row.created_at),
  decidedAt: row.decided_at == null ? null : Number(row.decided_at),
  decidedBy: row.decided_by,
});

/**
 * @param {string} id
 * @returns {Promise<Proposal|null>}
 */
export async function getProposal(id) {
  const row = await db.get(`SELECT ${COLUMNS} FROM agent_proposals WHERE id = @id`, { id });
  return row == null ? null : toProposal(row);
}

/**
 * The proposals a person may see: their own, and the shared ones of their jobs. Newest first.
 *
 * @param {Object} params
 * @param {string} params.userId
 * @param {string[]} params.jobIds
 * @param {string} [params.status]
 * @returns {Promise<Proposal[]>}
 */
export async function getProposalsFor({ userId, jobIds, status }) {
  const jobs = jobIds.length === 0 ? 'FALSE' : `job_id IN (${jobIds.map(() => '?').join(',')})`;
  const rows = await db.query(
    `SELECT ${COLUMNS} FROM agent_proposals
      WHERE (job_id IS NULL OR ${jobs})
        AND (user_id = ? OR (user_id IS NULL AND job_id IS NOT NULL))
        ${status == null ? '' : 'AND status = ?'}
      ORDER BY COALESCE(decided_at, created_at) DESC, id
      LIMIT 200`,
    [...jobIds, userId, ...(status == null ? [] : [status])],
  );
  return rows.map(toProposal);
}

/**
 * Everything ever proposed for a job, whoever it was for. Newest first.
 *
 * @param {string} jobId
 * @returns {Promise<Proposal[]>}
 */
export async function getProposalsOfJob(jobId) {
  const rows = await db.query(
    `SELECT ${COLUMNS} FROM agent_proposals WHERE job_id = @jobId ORDER BY created_at DESC, id`,
    { jobId },
  );
  return rows.map(toProposal);
}

/**
 * Store a proposal as pending, unless one for the same target already is.
 *
 * @param {Draft} draft
 * @returns {Promise<void>}
 */
async function insertProposal(draft) {
  await db.execute(
    `INSERT INTO agent_proposals (${COLUMNS})
     VALUES (@id, @userId, @jobId, @kind, @target, @diff, @evidence, @rationale, @source, 'pending', @now, NULL, NULL)
     ON CONFLICT DO NOTHING`,
    {
      id: nanoid(),
      userId: draft.userId,
      jobId: draft.jobId,
      kind: draft.kind,
      target: draft.target,
      diff: toJson(draft.diff),
      evidence: toJson(draft.evidence),
      rationale: draft.rationale ?? null,
      source: draft.source,
      now: Date.now(),
    },
  );
}

/**
 * Move a pending proposal to its end.
 *
 * @param {string} id
 * @param {'accepted'|'dismissed'|'superseded'} status
 * @param {string|null} [userId] Who decided.
 * @returns {Promise<boolean>} False when it was no longer pending, so of two people answering at once only one does.
 */
export async function closeProposal(id, status, userId = null) {
  const result = await db.execute(
    `UPDATE agent_proposals SET status = @status, decided_at = @now, decided_by = @userId
      WHERE id = @id AND status = 'pending'`,
    { id, status, userId, now: Date.now() },
  );
  return result.changes > 0;
}

const sameTarget = (a, b) => a.userId === b.userId && a.jobId === b.jobId && a.target === b.target;

/**
 * Offer a proposal, given what was proposed before.
 *
 * The same change as the pending one refreshes its evidence; another one takes its place. One that was
 * dismissed comes back only once twice as many ratings speak for it.
 *
 * @param {Draft} draft
 * @param {Proposal[]} earlier Earlier proposals, newest first.
 * @returns {Promise<void>}
 */
export async function offerProposal(draft, earlier) {
  const history = earlier.filter((proposal) => sameTarget(proposal, draft));
  const pending = history.find((proposal) => proposal.status === 'pending');
  if (pending != null && toJson(pending.diff) === toJson(draft.diff)) {
    await db.execute(`UPDATE agent_proposals SET evidence = @evidence WHERE id = @id AND status = 'pending'`, {
      id: pending.id,
      evidence: toJson(draft.evidence),
    });
    return;
  }
  const answered = history.find((proposal) => proposal.status === 'accepted' || proposal.status === 'dismissed');
  if (answered?.status === 'dismissed' && draft.evidence.count < 2 * answered.evidence.count) return;
  await db.withTransaction(async () => {
    if (pending != null) await closeProposal(pending.id, 'superseded');
    await insertProposal(draft);
  });
}
