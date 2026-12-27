/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { nanoid } from 'nanoid';
import db from '../storage/db.js';
import { fromJson, toJson } from '../../utils.js';
import { parseBreaches } from '../../utils/exploreMargin.js';

/**
 * What each person said about a listing.
 *
 * @typedef {'explore'|'pass'} Verdict
 *
 * @typedef {Object} Snapshot The listing as it was judged. The learner reads this and never the listing.
 * @property {{total: number|null, groups: Array<{id: string, score: number|null, missing: boolean, off: boolean}>}} score
 *   The rater's own score.
 * @property {Record<string, {raw: number|null, score: number|null, ideal: number|null, worst: number|null, missing: boolean}>} metrics
 *   Keyed `<group>.<metric>`.
 * @property {{title: string|null, address: string|null, price: number|null, currency: string|null, size: number|null, rooms: number|null}} listing
 *
 * @typedef {Object} Feedback
 * @property {string} id
 * @property {string|null} listingId Null once the listing is gone.
 * @property {string} userId
 * @property {string} jobId
 * @property {Verdict} verdict
 * @property {string[]} reasons What the person picked.
 * @property {string|null} note
 * @property {{reasons: string[], tags: string[]}|null} noteTags What the local LLM read out of the note.
 * @property {import('../../utils/exploreMargin.js').Breach[]|null} outside The limits it missed when it was judged.
 * @property {Snapshot} snapshot
 * @property {boolean} starred Whether this verdict put the listing on the watch list.
 * @property {number} createdAt
 */

const COLUMNS = `id, listing_id, user_id, job_id, verdict, reasons, note, note_tags, outside_filter, snapshot, starred, created_at`;

/** @returns {Feedback} */
const toFeedback = (row) => ({
  id: row.id,
  listingId: row.listing_id,
  userId: row.user_id,
  jobId: row.job_id,
  verdict: row.verdict,
  reasons: fromJson(row.reasons, []),
  note: row.note,
  noteTags: fromJson(row.note_tags, null),
  outside: parseBreaches(row.outside_filter),
  snapshot: fromJson(row.snapshot, {}),
  starred: row.starred === 1,
  createdAt: Number(row.created_at),
});

/**
 * Store a verdict. A second one by the same person on the same listing replaces the first.
 *
 * @param {Omit<Feedback, 'id'|'noteTags'|'createdAt'>} feedback
 * @returns {Promise<Feedback>}
 */
export async function saveFeedback({ listingId, userId, jobId, verdict, reasons, note, outside, snapshot, starred }) {
  const row = await db.get(
    `INSERT INTO listing_feedback (${COLUMNS})
     VALUES (@id, @listingId, @userId, @jobId, @verdict, @reasons, @note, NULL, @outside, @snapshot, @starred, @now)
     ON CONFLICT (listing_id, user_id) DO UPDATE SET
       job_id = @jobId, verdict = @verdict, reasons = @reasons, note = @note, note_tags = NULL,
       outside_filter = @outside, snapshot = @snapshot, starred = @starred, created_at = @now
     RETURNING ${COLUMNS}`,
    {
      id: nanoid(),
      listingId,
      userId,
      jobId,
      verdict,
      reasons: toJson(reasons),
      note,
      outside: outside?.length > 0 ? toJson(outside) : null,
      snapshot: toJson(snapshot),
      starred: starred ? 1 : 0,
      now: Date.now(),
    },
  );
  return toFeedback(row);
}

/**
 * @param {string} listingId
 * @param {string} userId
 * @returns {Promise<Feedback|null>}
 */
export async function getFeedback(listingId, userId) {
  const row = await db.get(
    `SELECT ${COLUMNS} FROM listing_feedback WHERE listing_id = @listingId AND user_id = @userId`,
    { listingId, userId },
  );
  return row == null ? null : toFeedback(row);
}

/**
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function deleteFeedback(id) {
  await db.execute(`DELETE FROM listing_feedback WHERE id = @id`, { id });
}

/**
 * Every verdict given on these jobs, the newest first.
 *
 * @param {string[]} jobIds
 * @returns {Promise<Feedback[]>}
 */
export async function getFeedbackForJobs(jobIds) {
  if (jobIds.length === 0) return [];
  const rows = await db.query(
    `SELECT ${COLUMNS} FROM listing_feedback
      WHERE job_id IN (${jobIds.map(() => '?').join(',')})
      ORDER BY created_at DESC, id`,
    jobIds,
  );
  return rows.map(toFeedback);
}

/**
 * Keep what the LLM read out of a note. Skipped when the note changed while it was reading.
 *
 * @param {Feedback} feedback
 * @param {{reasons: string[], tags: string[]}} noteTags
 * @returns {Promise<void>}
 */
export async function setNoteTags({ id, note }, noteTags) {
  await db.execute(`UPDATE listing_feedback SET note_tags = @noteTags WHERE id = @id AND note = @note`, {
    id,
    note,
    noteTags: toJson(noteTags),
  });
}
