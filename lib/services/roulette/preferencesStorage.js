/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import db from '../storage/db.js';
import { fromJson, toJson } from '../../utils.js';

/**
 * One person's own changes to a job's score, laid over the job's `score_config` whenever a listing is
 * scored for them. Written only when a suggestion is accepted.
 */

/**
 * @param {string} userId
 * @param {string[]} jobIds
 * @returns {Promise<Map<string, import('../score/config.js').ScoreConfig>>} By job id; jobs without any are absent.
 */
export async function getScorePreferences(userId, jobIds) {
  if (!userId || !Array.isArray(jobIds) || jobIds.length === 0) return new Map();
  const rows = await db.query(
    `SELECT job_id, config FROM score_preferences
      WHERE user_id = ? AND job_id IN (${jobIds.map(() => '?').join(',')})`,
    [userId, ...jobIds],
  );
  return new Map(rows.map((row) => [row.job_id, fromJson(row.config, null)]));
}

/**
 * @param {string} userId
 * @param {string} jobId
 * @param {import('../score/config.js').ScoreConfig} config The whole overlay, replacing the stored one.
 * @returns {Promise<void>}
 */
export async function saveScorePreferences(userId, jobId, config) {
  await db.execute(
    `INSERT INTO score_preferences (user_id, job_id, config, updated_at) VALUES (@userId, @jobId, @config, @now)
     ON CONFLICT (user_id, job_id) DO UPDATE SET config = @config, updated_at = @now`,
    { userId, jobId, config: toJson(config), now: Date.now() },
  );
}
