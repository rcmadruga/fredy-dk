/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { postcodeInfo } from './denmarkGeo.js';

/**
 * Which city a listing is in, for the city filter: the postal town of the postcode in its address,
 * without the district letters, so `København K` and `København Ø` are both `København`.
 */

/** A postcode followed by its town, `2100 København Ø`. A lone four-digit house number is not one. */
const POSTCODE = /(?<!\d)(\d{4})\s+(?=\p{L})/gu;

const DISTRICT = /\s+(?:[A-ZÆØÅ]|NV|SV|SØ|NØ)$/;

/** `Nykøbing F`, `M` and `Sj` are three different towns, so their letter is part of the name. */
const KEEP_SUFFIX = /^Nykøbing /;

/**
 * @param {string|null|undefined} address
 * @returns {string|null} The city, or null when the address carries no Danish postcode.
 */
export function cityOfAddress(address) {
  const matches = [...String(address ?? '').matchAll(POSTCODE)];
  // The last one: a postcode comes after the street.
  for (const match of matches.reverse()) {
    const info = postcodeInfo(match[1]);
    if (info) return KEEP_SUFFIX.test(info.name) ? info.name : info.name.replace(DISTRICT, '');
  }
  return null;
}
