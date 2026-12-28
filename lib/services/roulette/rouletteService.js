/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { parseBreaches } from '../../utils/exploreMargin.js';
import { getUsers } from '../storage/userStorage.js';
import { getHouseholdJobs } from '../storage/jobStorage.js';
import {
  countUnratedListings,
  getListingById,
  getListingsByIds,
  getUnratedListings,
} from '../storage/listingsStorage.js';
import { getListingGallery } from '../storage/listingMediaStorage.js';
import { createWatch, deleteWatch } from '../storage/watchListStorage.js';
import { attachScores } from '../score/context.js';
import { compactScore } from '../score/score.js';
import { fail } from '../serviceResult.js';
import { isTourJob } from '../tour/tourService.js';
import { deleteFeedback, getFeedback, getFeedbackForJobs, saveFeedback } from './feedbackStorage.js';
import { learnFromJob } from './learner/index.js';
import { learnFromNote } from './llm/notes.js';
import { draftJobsWhenDue } from './llm/jobDraft.js';
import { pickNextCard } from './nextCard.js';
import { getProposalsFor } from './proposalStorage.js';
import { REASONS, getCustomReasons } from './reasons.js';

/**
 * The roulette: one listing at a time, rated by each person of a job's household on their own.
 *
 * The household of a job is its owner and everyone it is shared with.
 */

/** Two people this many points apart disagree about a listing, even with the same verdict. */
export const DISAGREEMENT_POINTS = 25;

const MAX_NOTE_LENGTH = 500;

/** @param {number[]} values */
const mean = (values) => Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);

/**
 * The jobs a person rates, without the tour's example.
 *
 * @param {string} userId
 * @returns {Promise<Array<{id: string, name: string, dealType: string|null, members: string[]}>>}
 */
export async function getRouletteJobs(userId) {
  return (await getHouseholdJobs(userId)).filter((job) => !isTourJob(job.id));
}

/**
 * Score listings once per person of their job's household.
 *
 * @param {Object[]} listings
 * @param {Map<string, {members: string[]}>} jobs By id.
 * @returns {Promise<Map<string, Map<string, import('../score/score.js').ListingScore|null>>>} By listing,
 *   then by person.
 */
async function scoreForHousehold(listings, jobs) {
  const membersOf = (listing) => jobs.get(listing.job_id)?.members ?? [];
  const scores = new Map(listings.map((listing) => [listing.id, new Map()]));
  for (const userId of new Set(listings.flatMap(membersOf))) {
    const theirs = listings.filter((listing) => membersOf(listing).includes(userId));
    for (const { id, score } of await attachScores(theirs, { userId })) scores.get(id).set(userId, score);
  }
  return scores;
}

/**
 * @param {Map<string, import('../score/score.js').ListingScore|null>} scores By person.
 * @returns {number|null} The mean, or null when nobody has a score.
 */
function householdScore(scores) {
  const totals = [...scores.values()].map((score) => score?.total).filter((total) => total != null);
  return totals.length === 0 ? null : mean(totals);
}

/** @returns {Promise<Map<string, string>>} User names by id. */
async function userNames() {
  return new Map((await getUsers()).map((user) => [user.id, user.username]));
}

/** The figures a card and a list row show. */
const listingFacts = (listing) => ({
  id: listing.id,
  jobId: listing.job_id,
  jobName: listing.job_name,
  title: listing.title,
  address: listing.address,
  price: listing.price,
  currency: listing.currency,
  size: listing.size,
  rooms: listing.rooms,
  pricePerSqm: listing.price_per_sqm,
  buildYear: listing.build_year,
  energyClass: listing.energy_class,
  dealType: listing.dealType,
  provider: listing.provider,
  link: listing.link,
  imageUrl: listing.image_url,
  createdAt: listing.created_at,
});

/**
 * The next listing for a person to rate.
 *
 * @param {string} userId
 * @param {Object} [options]
 * @param {string} [options.jobId] Only this job.
 * @param {string[]} [options.skip] Listings put aside for now.
 * @param {() => number} [options.random]
 * @returns {Promise<{card: Object|null, left: number, rated: number, jobs: Object[], reasons: string[], customReasons: string[]}>}
 *   `left` counts what is left to rate, the skipped ones included.
 */
export async function getNextCard(userId, { jobId, skip = [], random } = {}) {
  const allJobs = await getRouletteJobs(userId);
  const jobs = new Map(allJobs.filter((job) => jobId == null || job.id === jobId).map((job) => [job.id, job]));
  const jobIds = [...jobs.keys()];
  const feedback = await getFeedbackForJobs(jobIds);
  const ratedByOthers = new Set(
    feedback
      .filter((row) => row.userId !== userId && jobs.get(row.jobId).members.includes(row.userId))
      .map((row) => row.listingId),
  );
  const open = await getUnratedListings({ jobIds, userId, skip });
  const scores = await scoreForHousehold(open, jobs);
  const picked = pickNextCard(
    open.map((listing) => {
      const outside = parseBreaches(listing.outside_filter);
      return {
        id: listing.id,
        score: householdScore(scores.get(listing.id)),
        off: outside == null ? null : Math.max(...outside.map((breach) => breach.by)),
        ratedByOther: ratedByOthers.has(listing.id),
      };
    }),
    random,
  );
  const listing = picked == null ? null : open.find((row) => row.id === picked.id);
  const names = await userNames();
  return {
    card: listing == null ? null : await toCard(listing, scores.get(listing.id), { userId, picked, names }),
    left: await countUnratedListings({ jobIds, userId }),
    rated: feedback.filter((row) => row.userId === userId).length,
    jobs: allJobs.map(({ id, name, dealType }) => ({ id, name, dealType })),
    reasons: [...REASONS],
    customReasons: await getCustomReasons(userId),
  };
}

/** What the card shows. Whether the other person said yes or no is not part of it: it would sway the answer. */
async function toCard(listing, scores, { userId, picked, names }) {
  return {
    ...listingFacts(listing),
    images: await getListingGallery(listing.id, listing.image_url),
    outside: parseBreaches(listing.outside_filter),
    score: scores.get(userId) ?? null,
    householdScore: picked.score,
    ratedByOther: picked.ratedByOther,
    members: [...scores].map(([id, score]) => ({
      userId: id,
      name: names.get(id) ?? '',
      isMe: id === userId,
      score: score == null ? null : compactScore(score),
    })),
  };
}

/** The listing as it is judged. See `Snapshot` in feedbackStorage. */
function snapshotOf(listing, score) {
  const metrics = {};
  for (const group of score?.groups ?? []) {
    for (const { key, raw, score: metricScore, ideal, worst, missing } of group.metrics) {
      metrics[key] = { raw, score: metricScore, ideal, worst, missing };
    }
  }
  const groups = (score?.groups ?? []).map(({ id, score: groupScore, missing, off }) => ({
    id,
    score: groupScore,
    missing,
    off,
  }));
  const { title, address, price, currency, size, rooms } = listing;
  return {
    score: { total: score?.total ?? null, groups },
    metrics,
    listing: { title, address, price, currency, size, rooms },
  };
}

/**
 * Store a person's verdict on a listing and learn from it. A second one replaces the first.
 *
 * "Worth exploring" puts the listing on their watch list. Turning a yes into a no takes it off again,
 * unless they had put it there themselves.
 *
 * @param {string} userId
 * @param {{listingId: string, verdict: string, reasons?: string[], note?: string}} input
 * @returns {Promise<import('../serviceResult.js').ServiceFailure|{ok: true, feedback: import('./feedbackStorage.js').Feedback}>}
 */
export async function rateListing(userId, { listingId, verdict, reasons = [], note } = {}) {
  if (verdict !== 'explore' && verdict !== 'pass') return fail('invalid', 'verdict must be explore or pass.');
  const known = [...REASONS, ...(await getCustomReasons(userId))];
  if (!Array.isArray(reasons) || reasons.some((reason) => !known.includes(reason))) {
    return fail('invalid', 'reasons holds one this user does not have.');
  }
  if (note != null && typeof note !== 'string') return fail('invalid', 'note must be text.');

  const listing = typeof listingId === 'string' ? await getListingById(listingId, userId) : null;
  const jobs = await getRouletteJobs(userId);
  if (listing == null || !jobs.some((job) => job.id === listing.job_id)) return fail('notFound', 'Listing not found.');

  const [{ score }] = await attachScores([listing], { userId });
  const previous = await getFeedback(listingId, userId);
  const watched = listing.isWatched === 1;
  let starred = previous?.starred === true && watched;
  if (verdict === 'explore' && !watched) {
    starred = (await createWatch(listingId, userId)).created;
  } else if (verdict === 'pass' && starred) {
    await deleteWatch(listingId, userId);
    starred = false;
  }

  const feedback = await saveFeedback({
    listingId,
    userId,
    jobId: listing.job_id,
    verdict,
    reasons: [...new Set(reasons)],
    note: note?.trim().slice(0, MAX_NOTE_LENGTH) || null,
    outside: parseBreaches(listing.outside_filter),
    snapshot: snapshotOf(listing, score),
    starred,
  });
  await learnFromJob(listing.job_id);
  // The LLM may take a minute, and nobody waits for it. Both log their own failures.
  void learnFromNote(feedback, listing);
  if (verdict === 'explore') void draftJobsWhenDue(userId);
  return { ok: true, feedback };
}

/**
 * Take a person's verdict back, and with it the star it set.
 *
 * @param {string} userId
 * @param {string} listingId
 * @returns {Promise<import('../serviceResult.js').ServiceFailure|{ok: true}>}
 */
export async function undoRating(userId, listingId) {
  const feedback = await getFeedback(listingId, userId);
  if (feedback == null) return fail('notFound', 'There is no rating to take back.');
  await deleteFeedback(feedback.id);
  if (feedback.starred) await deleteWatch(listingId, userId);
  await learnFromJob(feedback.jobId);
  return { ok: true };
}

/**
 * The listings the household does not agree on: opposite verdicts, or scores far apart.
 *
 * @param {string} userId
 * @returns {Promise<Array<{listingId: string, opposite: boolean, ratings: import('./feedbackStorage.js').Feedback[]}>>}
 *   The most recently rated first.
 */
async function findDisagreements(userId) {
  const jobs = new Map((await getRouletteJobs(userId)).map((job) => [job.id, job]));
  const rows = (await getFeedbackForJobs([...jobs.keys()])).filter(
    (row) => row.listingId != null && jobs.get(row.jobId).members.includes(row.userId),
  );
  return [...Map.groupBy(rows, (row) => row.listingId)]
    .map(([listingId, ratings]) => {
      const totals = ratings.map((row) => row.snapshot.score?.total).filter((total) => total != null);
      const apart = totals.length < 2 ? 0 : Math.max(...totals) - Math.min(...totals);
      return { listingId, ratings, apart, opposite: new Set(ratings.map((row) => row.verdict)).size > 1 };
    })
    .filter(({ opposite, apart }) => opposite || apart > DISAGREEMENT_POINTS);
}

/**
 * @param {string} userId
 * @returns {Promise<Object[]>} Each listing with what everyone said about it.
 */
export async function getDisagreements(userId) {
  const found = await findDisagreements(userId);
  const listings = new Map((await getListingsByIds(found.map((entry) => entry.listingId))).map((row) => [row.id, row]));
  const names = await userNames();
  return found
    .filter((entry) => listings.has(entry.listingId))
    .map(({ listingId, opposite, ratings }) => ({
      ...listingFacts(listings.get(listingId)),
      opposite,
      ratings: ratings.map((row) => ({
        userId: row.userId,
        name: names.get(row.userId) ?? '',
        isMe: row.userId === userId,
        verdict: row.verdict,
        reasons: row.reasons,
        note: row.note,
        total: row.snapshot.score?.total ?? null,
        groups: row.snapshot.score?.groups ?? [],
        createdAt: row.createdAt,
      })),
    }));
}

/**
 * What was said about the listings of a person's jobs, by everyone in them, the newest first.
 *
 * @param {string} userId
 * @param {{jobId?: string, verdict?: 'pass'|'explore', limit: number}} filter
 * @returns {Promise<Object[]>}
 */
export async function getRatings(userId, { jobId, verdict, limit }) {
  const jobIds = (await getRouletteJobs(userId)).map((job) => job.id).filter((id) => jobId == null || id === jobId);
  const rows = (await getFeedbackForJobs(jobIds))
    .filter((row) => verdict == null || row.verdict === verdict)
    .slice(0, limit);
  const listings = new Map(
    (await getListingsByIds([...new Set(rows.map((row) => row.listingId))])).map((row) => [row.id, row]),
  );
  const names = await userNames();
  return rows.map((row) => ({
    listingId: row.listingId,
    title: listings.get(row.listingId)?.title ?? null,
    name: names.get(row.userId) ?? '',
    isMe: row.userId === userId,
    verdict: row.verdict,
    reasons: row.reasons,
    note: row.note,
    total: row.snapshot.score?.total ?? null,
    createdAt: row.createdAt,
  }));
}

/**
 * The figures next to the menu entries.
 *
 * @param {string} userId
 * @returns {Promise<{suggestions: number, disagreements: number}>}
 */
export async function getRouletteCounts(userId) {
  const jobIds = (await getRouletteJobs(userId)).map((job) => job.id);
  return {
    suggestions: (await getProposalsFor({ userId, jobIds, status: 'pending' })).length,
    disagreements: (await getDisagreements(userId)).length,
  };
}

/**
 * The suggestions a person may answer, with the names and pictures their cards show.
 *
 * @param {string} userId
 * @param {string} [status]
 * @returns {Promise<Object[]>}
 */
export async function getSuggestions(userId, status) {
  const jobs = new Map((await getRouletteJobs(userId)).map((job) => [job.id, job]));
  const proposals = await getProposalsFor({ userId, jobIds: [...jobs.keys()], status });
  const names = await userNames();
  const listings = new Map(
    (await getListingsByIds([...new Set(proposals.flatMap((proposal) => proposal.evidence.listingIds ?? []))])).map(
      (row) => [row.id, row],
    ),
  );
  return proposals.map((proposal) => ({
    ...proposal,
    jobName: jobs.get(proposal.jobId)?.name ?? null,
    people: (proposal.evidence.userIds ?? []).map((id) => ({ name: names.get(id) ?? '', isMe: id === userId })),
    decidedByName: names.get(proposal.decidedBy) ?? null,
    listings: (proposal.evidence.listingIds ?? [])
      .filter((id) => listings.has(id))
      .map((id) => ({ id, title: listings.get(id).title, imageUrl: listings.get(id).image_url })),
  }));
}
