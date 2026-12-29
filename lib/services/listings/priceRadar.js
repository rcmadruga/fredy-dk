/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { attachScores } from '../score/context.js';
import { getListingById } from '../storage/listingsStorage.js';

/** @import { PriceChange } from '../../utils/formatListing.js' */
/** @import { RadarConfig } from '../../utils/radarConfig.js' */

/**
 * What a radar lets through of a batch of changes, all of one job.
 *
 * A home back on the market passes on its own switch. A price change passes when it is a drop, at
 * least as large as asked for, of a listing the radar covers: a watched one, or one that scores high
 * enough. A radar that names neither covers every listing.
 *
 * "Watched" and the score are the job owner's, who is also who the job's language and home addresses
 * come from.
 *
 * @param {PriceChange[]} changes
 * @param {{userId?: string}} job
 * @param {RadarConfig|null} radar From `normalizeRadarConfig`. Null lets everything through.
 * @returns {Promise<PriceChange[]>}
 */
export async function filterByRadar(changes, job, radar) {
  if (radar == null) return changes;

  const passing = new Set(changes.filter((change) => change.kind === 'backOnMarket' && radar.backOnMarket));
  const drops = changes.filter(
    (change) =>
      change.kind !== 'backOnMarket' &&
      change.direction === 'down' &&
      Math.abs(change.changePercent) >= (radar.minDropPct ?? 0),
  );

  if (!radar.watched && radar.minScore == null) {
    drops.forEach((change) => passing.add(change));
  } else if (drops.length > 0) {
    const rows = new Map();
    for (const { listing } of drops) {
      // Read again rather than taken from the change, which carries what a notification shows and not
      // what a score needs. As an admin: the job decides what is reported, not who may open it.
      const row = await getListingById(listing.id, job.userId, true, { includeGeometry: false });
      if (row != null) rows.set(listing.id, row);
    }
    const scored =
      radar.minScore == null ? [] : await attachScores([...rows.values()], { userId: job.userId, detail: false });
    const totals = new Map(scored.map((row) => [row.id, row.score?.total]));
    for (const change of drops) {
      const { id } = change.listing;
      const watched = radar.watched && rows.get(id)?.isWatched === 1;
      const scoresHigh = Number.isFinite(totals.get(id)) && totals.get(id) >= radar.minScore;
      if (watched || scoresHigh) passing.add(change);
    }
  }
  return changes.filter((change) => passing.has(change));
}
