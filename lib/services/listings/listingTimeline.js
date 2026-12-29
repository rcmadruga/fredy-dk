/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * What happened to one listing, gathered from the places that each remember a part of it.
 */

import { getListingEvents, getPriceHistory } from '../storage/listingsStorage.js';
import { getMarketReturnsOfListing } from '../storage/marketReturnStorage.js';

/**
 * @typedef {Object} TimelineEntry
 * @property {'found'|'price'|'offline'|'online'|'relisted'} type `online` is the same advert coming
 *   back, `relisted` the same home advertised again as a new one.
 * @property {number} at Epoch ms.
 * @property {number|null} [oldPrice]
 * @property {number|null} [newPrice]
 */

/**
 * @param {{id: string, created_at?: number|null}} listing
 * @returns {Promise<TimelineEntry[]>} Newest first.
 */
export async function getListingTimeline(listing) {
  const [prices, events, returns] = await Promise.all([
    getPriceHistory(listing.id, { limit: 1000 }),
    getListingEvents(listing.id),
    getMarketReturnsOfListing(listing.id),
  ]);

  const entries = [];
  if (listing.created_at != null) entries.push({ type: 'found', at: Number(listing.created_at) });

  // A reading is not a change: only a price that differs from the one before it is.
  for (let i = 1; i < prices.length; i++) {
    const oldPrice = Number(prices[i - 1].price);
    const newPrice = Number(prices[i].price);
    if (oldPrice !== newPrice) entries.push({ type: 'price', at: Number(prices[i].observed_at), oldPrice, newPrice });
  }

  for (const event of events) entries.push({ type: event.type, at: Number(event.at) });
  for (const back of returns) {
    // With no previous listing the advert itself came back, which `listing_events` already says.
    if (back.previousListingId == null) continue;
    entries.push({ type: 'relisted', at: Number(back.returnedAt), oldPrice: back.oldPrice, newPrice: back.newPrice });
  }

  return entries.sort((a, b) => b.at - a.at);
}
