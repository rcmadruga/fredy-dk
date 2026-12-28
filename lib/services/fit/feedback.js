/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import * as storage from '../storage/listingFeedbackStorage.js';
import { getListingById } from '../storage/listingsStorage.js';
import { buildScoreContexts } from '../score/context.js';
import { scoreListing } from '../score/score.js';
import { DEAL_TYPES } from '../dealType.js';
import logger from '../logger.js';
import { featuresOf, REASONS } from './model.js';

/**
 * Turning what a person did to a listing into a training row.
 */

/** What an action counts for next to an explicit thumb. */
const IMPLICIT_WEIGHT = 0.7;
/** History read back per call, so one request never scores the whole database. */
const BACKFILL_LIMIT = 100;

/**
 * What a listing's state says, or null when it says nothing. A thumb overrides everything. A status
 * means it got as far as an application or a contract, so it was liked, also when the contract fell
 * through. Hiding comes before the watchlist: a watched flat that was then hidden is over.
 *
 * @param {{thumb: number|null, status: string|null, hidden: boolean, watched: boolean, active: boolean}} signals
 * @returns {{label: 0|1, weight: number}|null}
 */
export function labelOf({ thumb, status, hidden, watched, active }) {
  if (thumb === 1 || thumb === -1) return { label: thumb === 1 ? 1 : 0, weight: 1 };
  if (status != null) return { label: 1, weight: IMPLICIT_WEIGHT };
  // Hiding an ad that is already gone is tidying up, not an opinion.
  if (hidden && active) return { label: 0, weight: IMPLICIT_WEIGHT };
  if (watched && !hidden) return { label: 1, weight: IMPLICIT_WEIGHT };
  return null;
}

/**
 * The listing's features as they are now, with the viewer's settings.
 *
 * @returns {Promise<{features: Record<string, number>, dealType: string}|null>}
 */
async function snapshot(listingId, userId) {
  const listing = await getListingById(listingId, userId, true, { includeGeometry: false, includeHidden: true });
  if (listing == null) return null;
  const [{ config, ctx, listing: row }] = await buildScoreContexts([listing], { userId });
  const score = scoreListing(row, config, ctx);
  return {
    features: featuresOf(score, ctx.kommuneCode),
    dealType: row.dealType === DEAL_TYPES.BUY ? DEAL_TYPES.BUY : DEAL_TYPES.RENT,
  };
}

/**
 * @param {string} listingId
 * @param {string} userId
 * @param {{thumb?: number|null, reasons?: string[], hidden?: boolean}} [change] `thumb` undefined
 *   keeps the stored one; `hidden` says the listing is about to be removed.
 */
async function record(listingId, userId, change = {}) {
  const stored = await storage.getFeedback(listingId, userId);
  const signals = await storage.getListingSignals(listingId, userId);
  if (signals == null) return;
  const thumb = change.thumb !== undefined ? change.thumb : (stored?.thumb ?? null);
  const reasons = thumb == null ? [] : (change.reasons ?? stored?.reasons ?? []);
  const verdict = labelOf({ ...signals, thumb, hidden: change.hidden === true });
  if (verdict == null) return storage.deleteFeedback(listingId, userId);
  const shot = await snapshot(listingId, userId);
  if (shot == null) return;
  await storage.saveFeedback({ listingId, userId, thumb, reasons, ...verdict, ...shot });
}

/**
 * Note what the listings' state now says. Fail-soft: learning must never break the action.
 *
 * @param {string[]} ids
 * @param {string} userId
 * @param {{hidden?: boolean}} [change]
 */
export async function recordFeedback(ids, userId, change) {
  for (const id of ids) {
    try {
      await record(id, userId, change);
    } catch (error) {
      logger.warn('Could not record listing feedback', error?.message);
    }
  }
}

/**
 * A restored listing is no longer anybody's dislike, whoever had hidden it.
 *
 * @param {string[]} ids
 */
export async function recordRestored(ids) {
  for (const id of ids) {
    try {
      for (const userId of await storage.getFeedbackUserIds(id)) await recordFeedback([id], userId);
    } catch (error) {
      logger.warn('Could not record listing feedback', error?.message);
    }
  }
}

/**
 * Store or clear an explicit thumb. Unlike {@link recordFeedback} this is the action itself, so a
 * failure is the caller's to report.
 *
 * @param {string} listingId
 * @param {string} userId
 * @param {1|-1|null} thumb
 * @param {string[]} [reasons]
 */
export async function setThumb(listingId, userId, thumb, reasons = []) {
  await record(listingId, userId, { thumb, reasons: reasons.filter((reason) => Object.hasOwn(REASONS, reason)) });
}

/**
 * The user's training rows, after reading back a batch of the history that predates the table.
 *
 * @param {string} userId
 * @returns {Promise<Object[]>}
 */
export async function loadFeedback(userId) {
  await recordFeedback(await storage.getUnrecordedLikedIds(userId, BACKFILL_LIMIT), userId);
  return storage.getAllFeedback(userId);
}
