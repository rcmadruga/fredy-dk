/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { nanoid } from 'nanoid';
import db from './db.js';
import logger from '../logger.js';
import { toJson, fromJson } from '../../utils.js';
import { DEAL_TYPES } from '../dealType.js';
import { getAllChannels } from './configuredAdapterStorage.js';
import { sharedWithUserSql } from '../security/access.js';
import { likeCi, orderText } from './sqlDialect.js';
import { normalizeExcludedLocations } from '../../utils/excludedLocations.js';

/**
 * Every channel on the instance, keyed by id.
 *
 * Built once per read call rather than joined per row: the table holds tens of rows on any real
 * instance, so one extra `SELECT` beats a correlated subquery inside the paginated job query, and
 * it keeps the three read paths sharing one code path.
 *
 * @returns {Map<string, import('./configuredAdapterStorage.js').Channel>}
 */
const buildChannelMap = async () => new Map((await getAllChannels()).map((channel) => [channel.id, channel]));

/**
 * Resolve a job's stored channel references into the adapter shape the rest of Fredy expects.
 *
 * This is the single place the indirection is unwrapped. `notify.js`, `FredyPipelineExecutioner`
 * and `Tracker` still receive `{ id, name, fields }` with `id` being the adapter type, exactly as
 * they did when the configuration was inline.
 *
 * A reference to a channel that no longer exists is dropped rather than passed on as a hole, which
 * matches how `notify.js` already tolerates an adapter that has been removed from the codebase.
 *
 * @param {string|null|undefined} raw - The stored JSON column.
 * @param {Map<string, import('./configuredAdapterStorage.js').Channel>} channelMap
 * @returns {Array<{id: string, name: string, fields: Record<string, any>, configuredAdapterId: string}>}
 */
const hydrateNotificationAdapter = (raw, channelMap) => {
  const parsed = fromJson(raw, []);
  // `fromJson` only guards NULL and a JSON parse failure - it returns whatever parsed
  // successfully, array or not. A column holding valid JSON that isn't an array (e.g. '{}',
  // written by something other than upsertJob, or corrupted by hand) would otherwise reach
  // `.map()` and throw, taking down the whole batch read (getJobs/queryJobs hydrate every row
  // in one pass), not just the offending job.
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map((ref) => channelMap.get(ref?.configuredAdapterId))
    .filter(Boolean)
    .map((channel) => ({
      id: channel.adapterId,
      name: channel.name,
      fields: channel.fields,
      configuredAdapterId: channel.id,
    }));
};

/**
 * Insert or update a job. Preserves original owner (userId) when updating an existing job.
 *
 * @param {Object} params
 * @param {string} [params.jobId] - Existing job id to update; omit to insert a new job.
 * @param {string} [params.name] - Job display name.
 * @param {Array<any>} [params.blacklist] - Blacklist entries; defaults to empty array.
 * @param {string[]} [params.excludedLocations] - Address substrings excluded by this job. Omitted
 *   on an update, the stored list is kept; omitted on an insert, it defaults to []. An empty list clears it.
 * @param {boolean} [params.enabled] - Whether the job is enabled; defaults to true.
 * @param {Array<any>} params.provider - Provider configuration list.
 * @param {Array<{configuredAdapterId: string}>} params.notificationAdapter - References into
 *   `configured_adapter`. Stored verbatim; the route is responsible for validating them.
 * @param {import('../../utils/commuteBudget.js').CommuteFilter|null} [params.commuteFilter] - How far
 *   this search is willing to travel, and what to do about a listing that is further. Null clears it.
 * @param {import('../score/config.js').ScoreConfig|null} [params.scoreConfig] - How this search weights
 *   and targets the listing score. Null clears it back to the defaults; omitted (undefined), an
 *   existing job keeps what it has.
 * @param {import('../../utils/marketFilter.js').MarketFilter|null} [params.marketFilter] - What this
 *   search expects of the market around a listing, and what to do about one that misses. Null clears it.
 * @param {number|null} [params.priceChangeThreshold] - The job's own smallest price change worth a
 *   notification, in percent. Null falls back to the instance setting.
 * @param {import('../../utils/paging.js').Paging|null} [params.paging] - More than one result page per
 *   run, and the pause between two. Null means one page.
 * @param {import('../../utils/exploreMargin.js').ExploreMargin|null} [params.exploreMargin] - How far outside its
 *   filters the job keeps listings for the roulette. Null switches it off; omitted (undefined), an existing
 *   job keeps what it has.
 * @param {string} params.userId - Owner user id for inserts; preserved on updates.
 * @param {'rent'|'buy'} [params.dealType] - Whether this job searches for something to rent or to buy.
 *   Omitted on an update, the stored value is kept; omitted on an insert, it defaults to renting.
 * @returns {void}
 */
export const upsertJob = async ({
  jobId,
  name,
  blacklist = [],
  excludedLocations,
  enabled = true,
  provider,
  notificationAdapter,
  userId,
  shareWithUsers = [],
  spatialFilter = null,
  specFilter = null,
  commuteFilter = null,
  scoreConfig = undefined,
  marketFilter = null,
  priceChangeThreshold = null,
  paging = null,
  exploreMargin = undefined,
  dealType = null,
}) => {
  const id = jobId || nanoid();
  const existing = (await db.query(`SELECT id, user_id FROM jobs WHERE id = @id LIMIT 1`, { id }))[0];
  const ownerId = existing ? existing.user_id : userId;
  if (existing) {
    await db.execute(
      `UPDATE jobs
       SET enabled = @enabled,
           name = @name,
           blacklist = @blacklist,
           excluded_locations = COALESCE(@excludedLocations, excluded_locations),
           provider = @provider,
           notification_adapter = @notification_adapter,
           shared_with_user = @shareWithUsers,
           spatial_filter = @spatialFilter,
           spec_filter = @specFilter,
           commute_filter = @commuteFilter,
           -- Unlike the commute filter, left alone when the caller does not mention it: the score
           -- config is edited in its own card, and an update that never heard of it (the MCP job
           -- draft, an older client) must not reset a job's weights to the defaults.
           score_config = CASE WHEN @scoreConfigGiven = 1 THEN @scoreConfig ELSE score_config END,
           market_filter = @marketFilter,
           price_change_threshold = @priceChangeThreshold,
           paging = @paging,
           -- Left alone when not mentioned, for the reason the score config is.
           explore_margin = CASE WHEN @exploreMarginGiven = 1 THEN @exploreMargin ELSE explore_margin END,
           -- Keeping the stored type when none is passed: an update that does not mention the
           -- deal type must not silently reclassify the job.
           deal_type = COALESCE(@dealType, deal_type)
       WHERE id = @id`,
      {
        id,
        enabled: enabled ? 1 : 0,
        name: name ?? null,
        blacklist: toJson(blacklist ?? []),
        excludedLocations:
          excludedLocations === undefined ? null : toJson(normalizeExcludedLocations(excludedLocations)),
        shareWithUsers: toJson(shareWithUsers ?? []),
        provider: toJson(provider ?? []),
        notification_adapter: toJson(notificationAdapter ?? []),
        spatialFilter: spatialFilter ? toJson(spatialFilter) : null,
        specFilter: specFilter ? toJson(specFilter) : null,
        commuteFilter: commuteFilter ? toJson(commuteFilter) : null,
        scoreConfigGiven: scoreConfig === undefined ? 0 : 1,
        scoreConfig: scoreConfig ? toJson(scoreConfig) : null,
        marketFilter: marketFilter ? toJson(marketFilter) : null,
        priceChangeThreshold: priceChangeThreshold ?? null,
        paging: paging ? toJson(paging) : null,
        exploreMarginGiven: exploreMargin === undefined ? 0 : 1,
        exploreMargin: exploreMargin ? toJson(exploreMargin) : null,
        dealType: dealType ?? null,
      },
    );
  } else {
    await db.execute(
      `INSERT INTO jobs (id, user_id, enabled, name, blacklist, excluded_locations, provider, notification_adapter, shared_with_user, spatial_filter, spec_filter, commute_filter, score_config, market_filter, price_change_threshold, paging, explore_margin, deal_type)
       VALUES (@id, @user_id, @enabled, @name, @blacklist, @excludedLocations, @provider, @notification_adapter, @shareWithUsers, @spatialFilter, @specFilter, @commuteFilter, @scoreConfig, @marketFilter, @priceChangeThreshold, @paging, @exploreMargin, @dealType)`,
      {
        id,
        user_id: ownerId,
        enabled: enabled ? 1 : 0,
        name: name ?? null,
        blacklist: toJson(blacklist ?? []),
        excludedLocations: toJson(normalizeExcludedLocations(excludedLocations)),
        provider: toJson(provider ?? []),
        shareWithUsers: toJson(shareWithUsers ?? []),
        notification_adapter: toJson(notificationAdapter ?? []),
        spatialFilter: spatialFilter ? toJson(spatialFilter) : null,
        specFilter: specFilter ? toJson(specFilter) : null,
        commuteFilter: commuteFilter ? toJson(commuteFilter) : null,
        scoreConfig: scoreConfig ? toJson(scoreConfig) : null,
        marketFilter: marketFilter ? toJson(marketFilter) : null,
        priceChangeThreshold: priceChangeThreshold ?? null,
        paging: paging ? toJson(paging) : null,
        exploreMargin: exploreMargin ? toJson(exploreMargin) : null,
        dealType: dealType ?? DEAL_TYPES.RENT,
      },
    );
  }
};

/**
 * The jobs that set their own smallest price change worth a notification.
 *
 * For the price tracker, which sweeps listings of every job in one run and would otherwise read a
 * job per listing.
 *
 * @returns {Map<string, number>} Threshold in percent, keyed by job id. Jobs without one are absent.
 */
export const getPriceChangeThresholdsByJob = async () =>
  new Map(
    (
      await db.query(
        `SELECT id, price_change_threshold AS threshold FROM jobs WHERE price_change_threshold IS NOT NULL`,
      )
    ).map((row) => [row.id, row.threshold]),
  );

/**
 * Get a single job by id.
 * @param {string} jobId - Job primary key.
 * @returns {Job|null} The job or null if not found.
 */
export const getJob = async (jobId) => {
  const row = (
    await db.query(
      `SELECT j.id,
            j.user_id AS "userId",
            j.enabled,
            j.name,
            j.blacklist,
            j.excluded_locations AS "excludedLocations",
            j.provider,
            j.shared_with_user,
            j.notification_adapter AS "notificationAdapter",
            j.spatial_filter AS "spatialFilter",
            j.spec_filter AS "specFilter",
            j.commute_filter AS "commuteFilter",
            j.market_filter AS "marketFilter",
            j.score_config AS "scoreConfig",
            j.price_change_threshold AS "priceChangeThreshold",
            j.paging,
            j.explore_margin AS "exploreMargin",
            j.deal_type AS "dealType",
            j.last_run_at AS "lastRunAt",
            (SELECT COUNT(1) FROM listings l WHERE l.job_id = j.id AND l.is_active = 1 AND l.manually_deleted = 0 AND l.outside_filter IS NULL) AS "numberOfFoundListings"
     FROM jobs j
     WHERE j.id = @id
       LIMIT 1`,
      { id: jobId },
    )
  )[0];
  if (!row) return null;
  const channelMap = await buildChannelMap();
  return {
    ...row,
    enabled: !!row.enabled,
    blacklist: fromJson(row.blacklist, []),
    excludedLocations: normalizeExcludedLocations(fromJson(row.excludedLocations, [])),
    provider: fromJson(row.provider, []),
    shared_with_user: fromJson(row.shared_with_user, []),
    notificationAdapter: hydrateNotificationAdapter(row.notificationAdapter, channelMap),
    spatialFilter: fromJson(row.spatialFilter, null),
    specFilter: fromJson(row.specFilter, null),
    commuteFilter: fromJson(row.commuteFilter, null),
    scoreConfig: fromJson(row.scoreConfig, null),
    marketFilter: fromJson(row.marketFilter, null),
    paging: fromJson(row.paging, null),
    exploreMargin: fromJson(row.exploreMargin, null),
  };
};

/**
 * What the listing score needs to know about a set of jobs, in one query.
 *
 * Narrow on purpose: the score is computed for every row of a page, which can span several jobs, and
 * hydrating the notification channels and providers of each would be work nobody reads.
 *
 * @param {string[]} jobIds
 * @returns {Map<string, {dealType: ('rent'|'buy'|null), specFilter: Object|null, commuteFilter: Object|null, scoreConfig: Object|null}>}
 */
export const getJobsForScoring = async (jobIds) => {
  const unique = [...new Set((Array.isArray(jobIds) ? jobIds : []).filter((id) => typeof id === 'string' && id))];
  const byId = new Map();
  for (let offset = 0; offset < unique.length; offset += 500) {
    const chunk = unique.slice(offset, offset + 500);
    const rows = await db.query(
      `SELECT id, deal_type AS "dealType", spec_filter AS "specFilter", commute_filter AS "commuteFilter",
              score_config AS "scoreConfig"
       FROM jobs
       WHERE id IN (${chunk.map(() => '?').join(',')})`,
      chunk,
    );
    for (const row of rows) {
      byId.set(row.id, {
        dealType: row.dealType ?? null,
        specFilter: fromJson(row.specFilter, null),
        commuteFilter: fromJson(row.commuteFilter, null),
        scoreConfig: fromJson(row.scoreConfig, null),
      });
    }
  }
  return byId;
};

/**
 * Change a job's limits and excluded places, and nothing else.
 *
 * For an accepted roulette suggestion. {@link upsertJob} writes the whole row, so going through it would
 * put back every other setting as it was read a moment earlier.
 *
 * @param {string} jobId
 * @param {Object} patch
 * @param {Object|null} [patch.specFilter] Replaces the limits.
 * @param {Object|null} [patch.commuteFilter] Replaces the commute limits.
 * @param {string[]} [patch.excludedLocations] Replaces the list.
 * @returns {Promise<void>}
 */
export const updateJobFilters = async (jobId, { specFilter, commuteFilter, excludedLocations }) => {
  if (commuteFilter !== undefined) {
    await db.execute(`UPDATE jobs SET commute_filter = @value WHERE id = @jobId`, {
      jobId,
      value: commuteFilter ? toJson(commuteFilter) : null,
    });
  }
  if (specFilter !== undefined) {
    await db.execute(`UPDATE jobs SET spec_filter = @value WHERE id = @jobId`, {
      jobId,
      value: specFilter ? toJson(specFilter) : null,
    });
  }
  if (excludedLocations !== undefined) {
    await db.execute(`UPDATE jobs SET excluded_locations = @value WHERE id = @jobId`, {
      jobId,
      value: toJson(normalizeExcludedLocations(excludedLocations)),
    });
  }
};

/**
 * The jobs a person rates in the roulette: their own and the ones shared with them. An admin gets no
 * more than that, because a verdict teaches the household of the job, and being able to see every job
 * does not make an admin part of it.
 *
 * @param {string} userId
 * @returns {Promise<Array<{id: string, name: string, dealType: string|null, members: string[]}>>} `members`
 *   is everyone the job belongs to, the owner first.
 */
export const getHouseholdJobs = async (userId) => {
  const rows = await db.query(
    `SELECT j.id, j.name, j.deal_type AS "dealType", j.user_id AS "ownerId", j.shared_with_user AS "sharedWith"
     FROM jobs j
     WHERE ${sharedWithUserSql(db.dialect, 'j')}
     ORDER BY ${orderText(db.dialect, 'j.name')}, j.id`,
    { userId },
  );
  return rows.map(({ ownerId, sharedWith, ...job }) => ({
    ...job,
    members: [...new Set([ownerId, ...fromJson(sharedWith, [])])],
  }));
};

/**
 * Record the timestamp at which a job was last triggered.
 *
 * Called from the job execution service when a job starts running. The value
 * is persisted so that the dashboard "last search" KPI survives restarts and
 * can be computed per accessible user.
 *
 * @param {string} jobId - Job primary key.
 * @param {number} timestamp - Epoch milliseconds.
 * @returns {void}
 */
export const updateJobLastRunAt = async (jobId, timestamp) => {
  await db.execute(`UPDATE jobs SET last_run_at = @timestamp WHERE id = @id`, {
    id: jobId,
    timestamp,
  });
};

/**
 * Update job enabled status.
 * @param {{jobId: string, status: boolean}} params - Parameters.
 * @returns {void}
 */
export const setJobStatus = async ({ jobId, status }) => {
  await db.execute(`UPDATE jobs SET enabled = @enabled WHERE id = @id`, {
    id: jobId,
    enabled: status ? 1 : 0,
  });
};

/**
 * Append words to a job's blacklist, deduplicating case-insensitively while preserving input.
 *
 * @param {string} jobId - Job id.
 * @param {string[]} wordsToAppend - List of words to add.
 * @returns {{ blacklist: string[], added: string[] }|null}
 */
export const appendJobBlacklist = async (jobId, wordsToAppend) => {
  return await db.withTransaction(async () => {
    const row = (await db.query(`SELECT blacklist FROM jobs WHERE id = @id LIMIT 1`, { id: jobId }))[0];
    if (!row) return null;
    const currentBlacklist = fromJson(row.blacklist, []);
    const existingLower = new Set(currentBlacklist.map((item) => String(item).toLowerCase()));

    const added = [];
    for (const word of wordsToAppend) {
      const lower = word.toLowerCase();
      if (!existingLower.has(lower)) {
        existingLower.add(lower);
        added.push(word);
      }
    }

    if (added.length === 0) {
      return {
        blacklist: currentBlacklist,
        added: [],
      };
    }

    const updatedBlacklist = [...currentBlacklist, ...added];
    await db.execute(`UPDATE jobs SET blacklist = @blacklist WHERE id = @id`, {
      id: jobId,
      blacklist: toJson(updatedBlacklist),
    });

    return {
      blacklist: updatedBlacklist,
      added,
    };
  });
};

/**
 * Remove a job by id. Listings are deleted automatically due to FK ON DELETE CASCADE.
 * @param {string} jobId - Job id.
 * @returns {void}
 */
export const removeJob = async (jobId) => {
  // listings table has FK ON DELETE CASCADE via job_id
  await db.execute(`DELETE FROM jobs WHERE id = @id`, { id: jobId });
};

export const removeJobsByUserId = async (userId) => {
  // Count jobs to log similar to previous behavior
  const count =
    (await db.query(`SELECT COUNT(1) AS c FROM jobs WHERE user_id = @user_id`, { user_id: userId }))[0]?.c ?? 0;
  await db.execute(`DELETE FROM jobs WHERE user_id = @user_id`, { user_id: userId });
  if (count > 0) {
    logger.info(`Removed ${count} jobs for user ${userId}`);
  }
};

/**
 * Get all jobs.
 *
 * By default only enabled jobs are returned, since most callers (scheduler,
 * geocoding cron, tracker, dashboard) operate on active jobs only. The UI,
 * however, must also be able to load disabled jobs (e.g. to edit them or view
 * their listings), so it passes `includeDisabled: true`.
 *
 * `visibleTo` narrows the list in SQL to the jobs a user may see. Without it a user with one job
 * paid, on every visit to the job list or the dashboard, for counting the listings of every job on
 * the instance and hydrating every channel, only for the route to throw all but theirs away. The
 * route still decides access with `canAccessJob`; this is what keeps it from deciding over all of
 * them.
 *
 * @param {Object} [params]
 * @param {boolean} [params.includeDisabled=false] - When true, disabled jobs are included.
 * @param {{id: string, isAdmin?: boolean}|null} [params.visibleTo=null] - Only the jobs this user
 *   owns or was given, or all of them for an admin.
 * @returns {Job[]} List of jobs ordered by name (NULLs last).
 */
export const getJobs = async ({ includeDisabled = false, visibleTo = null } = {}) => {
  const where = [];
  if (!includeDisabled) where.push('j.enabled = 1');
  if (visibleTo != null && visibleTo.isAdmin !== true) where.push(sharedWithUserSql(db.dialect));
  const rows = await db.query(
    `SELECT j.id,
            j.user_id AS "userId",
            j.enabled,
            j.name,
            j.blacklist,
            j.excluded_locations AS "excludedLocations",
            j.provider,
            j.shared_with_user,
            j.notification_adapter AS "notificationAdapter",
            j.spatial_filter AS "spatialFilter",
            j.spec_filter AS "specFilter",
            j.commute_filter AS "commuteFilter",
            j.market_filter AS "marketFilter",
            j.score_config AS "scoreConfig",
            j.price_change_threshold AS "priceChangeThreshold",
            j.paging,
            j.explore_margin AS "exploreMargin",
            j.deal_type AS "dealType",
            j.last_run_at AS "lastRunAt",
            (SELECT COUNT(1) FROM listings l WHERE l.job_id = j.id AND l.is_active = 1 AND l.manually_deleted = 0 AND l.outside_filter IS NULL) AS "numberOfFoundListings"
     FROM jobs j
     ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY j.name IS NULL, ${orderText(db.dialect, 'j.name')}`,
    { userId: visibleTo?.id ?? '__NO_USER__' },
  );
  const channelMap = await buildChannelMap();
  return rows.map((row) => ({
    ...row,
    enabled: !!row.enabled,
    blacklist: fromJson(row.blacklist, []),
    excludedLocations: normalizeExcludedLocations(fromJson(row.excludedLocations, [])),
    provider: fromJson(row.provider, []),
    shared_with_user: fromJson(row.shared_with_user, []),
    notificationAdapter: hydrateNotificationAdapter(row.notificationAdapter, channelMap),
    spatialFilter: fromJson(row.spatialFilter, null),
    specFilter: fromJson(row.specFilter, null),
    commuteFilter: fromJson(row.commuteFilter, null),
    scoreConfig: fromJson(row.scoreConfig, null),
    marketFilter: fromJson(row.marketFilter, null),
    paging: fromJson(row.paging, null),
    exploreMargin: fromJson(row.exploreMargin, null),
  }));
};

/**
 * Query jobs with pagination, filtering and sorting.
 *
 * @param {Object} params
 * @param {number} [params.pageSize=50]
 * @param {number} [params.page=1]
 * @param {string} [params.freeTextFilter]
 * @param {object} [params.activityFilter]
 * @param {string|null} [params.sortField=null]
 * @param {('asc'|'desc')} [params.sortDir='asc']
 * @param {string} [params.userId] - Current user id used to scope jobs (ignored for admins).
 * @param {boolean} [params.isAdmin=false] - When true, returns all jobs.
 * @returns {{ totalNumber:number, page:number, result:Object[] }}
 */
export const queryJobs = async ({
  pageSize = 50,
  page = 1,
  activityFilter,
  freeTextFilter,
  sortField = null,
  sortDir = 'asc',
  userId = null,
  isAdmin = false,
} = {}) => {
  // sanitize inputs
  const safePageSize = Number.isFinite(pageSize) && pageSize > 0 ? Math.min(1000, Math.floor(pageSize)) : 50;
  const safePage = Number.isFinite(page) && page > 0 ? Math.floor(page) : 1;
  const offset = (safePage - 1) * safePageSize;

  // build WHERE filter
  const whereParts = [];
  const params = { limit: safePageSize, offset };
  params.userId = userId || '__NO_USER__';

  if (!isAdmin) {
    whereParts.push(sharedWithUserSql(db.dialect));
  }

  if (freeTextFilter && String(freeTextFilter).trim().length > 0) {
    params.filter = `%${String(freeTextFilter).trim()}%`;
    whereParts.push(`(j.name ${likeCi(db.dialect)} @filter)`);
  }

  if (activityFilter === true) {
    whereParts.push('(j.enabled = 1)');
  } else if (activityFilter === false) {
    whereParts.push('(j.enabled = 0)');
  }

  const whereSql = whereParts.length ? `WHERE ${whereParts.join(' AND ')}` : '';

  // whitelist sortable fields
  const sortable = new Set(['name', 'numberOfFoundListings', 'enabled']);
  const safeSortField = sortField && sortable.has(sortField) ? sortField : null;
  const safeSortDir = String(sortDir).toLowerCase() === 'desc' ? 'DESC' : 'ASC';

  let orderSql = `ORDER BY j.name IS NULL, ${orderText(db.dialect, 'j.name')} ASC`;
  if (safeSortField) {
    if (safeSortField === 'numberOfFoundListings') {
      orderSql = `ORDER BY "numberOfFoundListings" ${safeSortDir}`;
    } else {
      const column = `j.${safeSortField}`;
      orderSql = `ORDER BY ${safeSortField === 'name' ? orderText(db.dialect, column) : column} ${safeSortDir}`;
    }
  }

  // count total
  const countRow = await db.query(
    `SELECT COUNT(1) as cnt
     FROM jobs j
       ${whereSql}`,
    params,
  );
  const totalNumber = countRow?.[0]?.cnt ?? 0;

  // fetch page
  const rows = await db.query(
    `SELECT j.id,
            j.user_id AS "userId",
            j.enabled,
            j.name,
            j.blacklist,
            j.excluded_locations AS "excludedLocations",
            j.provider,
            j.shared_with_user,
            j.notification_adapter AS "notificationAdapter",
            j.spatial_filter AS "spatialFilter",
            j.spec_filter AS "specFilter",
            j.commute_filter AS "commuteFilter",
            j.market_filter AS "marketFilter",
            j.score_config AS "scoreConfig",
            j.price_change_threshold AS "priceChangeThreshold",
            j.paging,
            j.explore_margin AS "exploreMargin",
            j.deal_type AS "dealType",
            j.last_run_at AS "lastRunAt",
            (SELECT COUNT(1) FROM listings l WHERE l.job_id = j.id AND l.is_active = 1 AND l.manually_deleted = 0 AND l.outside_filter IS NULL) AS "numberOfFoundListings"
     FROM jobs j
       ${whereSql}
       ${orderSql}
       LIMIT @limit OFFSET @offset`,
    params,
  );

  const channelMap = await buildChannelMap();
  const result = rows.map((row) => ({
    ...row,
    enabled: !!row.enabled,
    blacklist: fromJson(row.blacklist, []),
    excludedLocations: normalizeExcludedLocations(fromJson(row.excludedLocations, [])),
    provider: fromJson(row.provider, []),
    shared_with_user: fromJson(row.shared_with_user, []),
    notificationAdapter: hydrateNotificationAdapter(row.notificationAdapter, channelMap),
    spatialFilter: fromJson(row.spatialFilter, null),
    specFilter: fromJson(row.specFilter, null),
    commuteFilter: fromJson(row.commuteFilter, null),
    scoreConfig: fromJson(row.scoreConfig, null),
    marketFilter: fromJson(row.marketFilter, null),
    paging: fromJson(row.paging, null),
    exploreMargin: fromJson(row.exploreMargin, null),
  }));

  return { totalNumber, page: safePage, result };
};
