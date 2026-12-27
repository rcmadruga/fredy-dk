/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * The roulette: what each person thinks of a listing, what was learned from it, and the listings kept
 * just outside a job's filters so there is something to learn from.
 *
 * - `listing_feedback`: one verdict per person and listing. `snapshot` holds the scores and figures of
 *   the listing at that moment; the learner reads nothing else, so a purge (`listing_id` becomes NULL)
 *   or a later price change never rewrites what was judged. `starred` says the verdict put the listing
 *   on the watch list, so taking the verdict back can take it off again. `note_tags` is what the local
 *   LLM read out of the note, kept apart from the reasons the person picked.
 * - `score_preferences`: a person's own changes to a job's score, laid over `jobs.score_config`.
 * - `agent_proposals`: suggestions waiting for an answer, and the answers. `user_id` NULL is a proposal
 *   about something the household shares (a job's filter); `target` names what it would change, and only
 *   one proposal per target may be pending, which the partial unique index holds.
 * - `jobs.explore_margin`: how far outside its filters a job keeps listings for the roulette. NULL is off.
 * - `listings.outside_filter`: which limits a listing kept that way misses. NULL for every other row.
 *
 * @param {{ dialect: 'sqlite' | 'postgres', execute: Function }} tx
 * @returns {Promise<void>}
 */
export async function up(tx) {
  const time = tx.dialect === 'postgres' ? 'BIGINT' : 'INTEGER';

  await tx.execute(`CREATE TABLE listing_feedback
    (
      id             TEXT PRIMARY KEY,
      listing_id     TEXT REFERENCES listings (id) ON DELETE SET NULL,
      user_id        TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      job_id         TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
      verdict        TEXT NOT NULL,
      reasons        TEXT NOT NULL,
      note           TEXT,
      note_tags      TEXT,
      outside_filter TEXT,
      snapshot       TEXT NOT NULL,
      starred        ${time} NOT NULL DEFAULT 0,
      created_at     ${time} NOT NULL
    )`);
  await tx.execute(`CREATE UNIQUE INDEX idx_listing_feedback_listing_user ON listing_feedback (listing_id, user_id)`);
  await tx.execute(`CREATE INDEX idx_listing_feedback_job ON listing_feedback (job_id, created_at)`);

  await tx.execute(`CREATE TABLE score_preferences
    (
      user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      job_id     TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
      config     TEXT NOT NULL,
      updated_at ${time} NOT NULL,
      PRIMARY KEY (user_id, job_id)
    )`);

  await tx.execute(`CREATE TABLE agent_proposals
    (
      id         TEXT PRIMARY KEY,
      user_id    TEXT REFERENCES users (id) ON DELETE CASCADE,
      job_id     TEXT REFERENCES jobs (id) ON DELETE CASCADE,
      kind       TEXT NOT NULL,
      target     TEXT NOT NULL,
      diff       TEXT NOT NULL,
      evidence   TEXT NOT NULL,
      rationale  TEXT,
      source     TEXT NOT NULL,
      status     TEXT NOT NULL,
      created_at ${time} NOT NULL,
      decided_at ${time},
      decided_by TEXT
    )`);
  await tx.execute(`CREATE INDEX idx_agent_proposals_job ON agent_proposals (job_id, status)`);
  await tx.execute(`CREATE UNIQUE INDEX idx_agent_proposals_pending
      ON agent_proposals (COALESCE(job_id, ''), COALESCE(user_id, ''), target) WHERE status = 'pending'`);

  await tx.execute(`ALTER TABLE jobs ADD COLUMN explore_margin TEXT`);
  await tx.execute(`ALTER TABLE listings ADD COLUMN outside_filter TEXT`);
}
