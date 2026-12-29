/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * Whether a profile is set to Denmark. The market is stored with the buying half; a household that
 * only saved renting has nothing there, so its country answers. Mirrors the server's
 * `isDanishMarket`.
 *
 * @param {{rulesCountry?: string, financing?: {market?: string}}|null|undefined} profile
 * @returns {boolean}
 */
export function isDanishMarket(profile) {
  const market = profile?.financing?.market;
  return market === 'dk' || (market == null && profile?.rulesCountry === 'dk');
}

/**
 * Which purchase model a link into the calculator asks for.
 *
 * `market` says it outright. A link that names a country's `rules` comes from a home judged with
 * them, so it leaves the Danish model too: with Denmark saved as the last market, a Dutch home would
 * otherwise have its euros read as kroner.
 *
 * @param {URLSearchParams} searchParams The calculator page's query.
 * @returns {'dk'|'de'|null} Null when the link does not say, which keeps the saved market.
 */
export function marketFromSearch(searchParams) {
  const market = searchParams.get('market');
  if (market === 'dk' || market === 'de') {
    return market;
  }
  return /^[a-z]{2}$/.test(searchParams.get('rules') ?? '') ? 'de' : null;
}
