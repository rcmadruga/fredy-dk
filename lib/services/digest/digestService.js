/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { attachScores } from '../score/context.js';
import { getChannel } from '../storage/configuredAdapterStorage.js';
import {
  claimDigest,
  getDigestPriceHistory,
  getDigestRows,
  getDigestSchedules,
  releaseDigest,
} from '../storage/digestStorage.js';
import { getJob } from '../storage/jobStorage.js';
import { queryListings } from '../storage/listingsStorage.js';
import { getAddresses, getSettings, getUserSettings } from '../storage/settingsStorage.js';
import { getThresholdPercent } from '../listings/priceHistoryService.js';
import { findModifiableJob } from '../jobs/jobService.js';
import { canUseChannel } from '../security/channelAccess.js';
import { fail } from '../serviceResult.js';
import { isTourJob } from '../tour/tourService.js';
import { addressesWithBudget, exceedsCommuteBudget, normalizeCommuteFilter } from '../../utils/commuteBudget.js';
import { digestTimeZone, duePeriod } from '../../utils/digest.js';
import { compileExcludedLocations, matchesExcludedLocation } from '../../utils/excludedLocations.js';
import { missesMarketTarget, normalizeMarketFilter } from '../../utils/marketFilter.js';
import * as notify from '../../notification/notify.js';
import logger from '../logger.js';
import { buildDigest } from './digestContent.js';
import { digestData } from './digestData.js';

/**
 * The weekly digest of a job: gathering it, sending it, and sending the ones that are due.
 */

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** The storage hands out at most this many listings at once. */
const PAGE_SIZE = 1000;

/**
 * The listings a job found in a period, best score first.
 *
 * Leaves out what the job holds back from its notifications (a commute or market limit set to
 * "don't notify"), because the digest is one, and what the user added by hand and so already knows.
 *
 * @param {Object} job
 * @param {{from: number, to: number}} period
 * @param {Object} userSettings The job owner's.
 * @returns {Promise<Object[]>} Rows with `score` and `travelTimes`.
 */
async function newListings(job, { from, to }, userSettings) {
  const rows = [];
  for (let page = 1; ; page += 1) {
    const { result, totalNumber } = await queryListings({
      jobIdFilter: job.id,
      createdAfter: from,
      createdBefore: to - 1,
      userId: job.userId,
      // The job is the scope here. The owner may see all of its listings anyway.
      isAdmin: true,
      page,
      pageSize: PAGE_SIZE,
    });
    rows.push(...result);
    if (result.length === 0 || rows.length >= totalNumber) break;
  }

  const holdsBack = (filter) => filter != null && filter.action !== 'mark';
  const market = normalizeMarketFilter(job.marketFilter);
  const commute = normalizeCommuteFilter(job.commuteFilter);
  const addresses = holdsBack(commute) ? addressesWithBudget(getAddresses(userSettings), commute) : [];
  const kept = rows.filter(
    (row) =>
      row.is_active !== 0 &&
      !row.added_manually &&
      !(holdsBack(market) && missesMarketTarget(row, market)) &&
      !(addresses.length > 0 && exceedsCommuteBudget(row.travelTimes, addresses)),
  );

  const scored = await attachScores(kept, { userId: job.userId, detail: false });
  return scored.sort(
    (a, b) => (b.score?.total ?? -1) - (a.score?.total ?? -1) || Number(b.created_at) - Number(a.created_at),
  );
}

/**
 * Build a job's digest for a period.
 *
 * @param {Object} job As `getJob` returns it.
 * @param {{from: number, to: number}} period
 * @returns {Promise<import('./digestContent.js').Digest>}
 */
export async function createDigest(job, period) {
  const settings = await getSettings();
  const userSettings = (await getUserSettings(job.userId)) ?? {};
  const excluded = compileExcludedLocations(job.excludedLocations);
  const isWanted = (row) => !matchesExcludedLocation(row.address, excluded);

  const fresh = (await newListings(job, period, userSettings)).filter(isWanted);
  const rows = (await getDigestRows(job.id)).filter(isWanted);
  const history = await getDigestPriceHistory(job.id, period.to);
  const minDropPercent = job.priceChangeThreshold ?? (await getThresholdPercent());

  return buildDigest({
    jobName: job.name || job.id,
    language: userSettings.language ?? 'en',
    timeZone: digestTimeZone(settings),
    baseUrl: settings?.baseUrl,
    period,
    fresh,
    data: digestData(rows, history, period, minDropPercent),
  });
}

/**
 * Build a digest and send it to a set of channels. A channel that fails does not stop the others.
 *
 * @param {Object} job
 * @param {string[]} channelIds
 * @param {{from: number, to: number}} period
 * @returns {Promise<{sent: number, failed: number}>} Channels that no longer exist count as failed.
 */
async function deliverDigest(job, channelIds, period) {
  const channels = (await Promise.all(channelIds.map((id) => getChannel(id)))).filter(Boolean);
  if (channels.length === 0) return { sent: 0, failed: channelIds.length };

  const digest = await createDigest(job, period);
  const outcomes = await Promise.allSettled(
    notify.sendDigest(
      digest,
      channels.map(({ id, adapterId, name, fields }) => ({ id: adapterId, name, fields, configuredAdapterId: id })),
      job.id,
      (await getSettings())?.baseUrl ?? '',
    ),
  );
  for (const outcome of outcomes) {
    if (outcome.status === 'rejected') {
      logger.error(`A channel failed to send the weekly digest of job '${job.id}'`, outcome.reason);
    }
  }
  const sent = outcomes.filter((outcome) => outcome.status === 'fulfilled').length;
  return { sent, failed: channelIds.length - sent };
}

/**
 * Send every digest whose time has come and that has not gone out yet.
 *
 * A digest that reached no channel at all is tried again on the next call. One that reached some of
 * them is not, because the others would get it twice.
 *
 * @param {number} [now]
 * @returns {Promise<number>} How many went out.
 */
export async function sendDueDigests(now = Date.now()) {
  const timeZone = digestTimeZone(await getSettings());
  let count = 0;
  for (const { id, config, lastSentAt } of await getDigestSchedules()) {
    const period = duePeriod(config, lastSentAt, now, timeZone);
    if (period == null || isTourJob(id) || !(await claimDigest(id, period.to, now))) continue;
    let sent = 0;
    try {
      const job = await getJob(id);
      if (job != null) ({ sent } = await deliverDigest(job, config.channelIds, period));
    } catch (error) {
      logger.error(`Failed to send the weekly digest of job '${id}'`, error);
    }
    if (sent > 0) count += 1;
    else await releaseDigest(id, now, lastSentAt);
  }
  return count;
}

/**
 * Send a job's digest of the last seven days right away, to see what it looks like.
 *
 * Leaves the schedule alone: the next one still goes out on its day.
 *
 * @param {{id: string, isAdmin?: boolean}} user
 * @param {string} jobId
 * @param {unknown} channelIds The channels picked in the form, which need not be saved yet.
 * @returns {Promise<import('../serviceResult.js').ServiceFailure|{ok: true, sent: number, failed: number}>}
 */
export async function sendDigestNow(user, jobId, channelIds) {
  const found = await findModifiableJob(user, jobId);
  if (!found.ok) return found;
  if (user?.isAdmin !== true && (await getSettings()).demoMode) {
    return fail('forbidden', 'The demo instance sends no notifications.');
  }
  if (!Array.isArray(channelIds) || channelIds.length === 0 || !channelIds.every((id) => typeof id === 'string')) {
    return fail('invalid', 'The weekly digest needs at least one notification channel.');
  }
  const unique = [...new Set(channelIds)];
  for (const id of unique) {
    const channel = await getChannel(id);
    if (channel == null) return fail('invalid', `Unknown notification channel: ${id}`);
    if (!canUseChannel(user, channel)) {
      return fail('forbidden', 'You are not allowed to use one of the selected notification channels.');
    }
  }
  const now = Date.now();
  const { sent, failed } = await deliverDigest(found.job, unique, { from: now - WEEK_MS, to: now });
  if (sent === 0) return fail('failed', 'No channel accepted the digest. The log says why.');
  return { ok: true, sent, failed };
}
