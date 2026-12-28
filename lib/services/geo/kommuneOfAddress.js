/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { kommuneOfPostcode } from './denmarkGeo.js';

/** A postcode followed by its town, `2100 København Ø`. A lone four-digit house number is not one. */
const POSTCODE = /(?<!\d)(\d{4})\s+(?=\p{L})/gu;

/**
 * Which kommune a listing is in, from the postcode in its address. A postcode across a border counts
 * for the kommune holding most of it.
 *
 * @param {string|null|undefined} address
 * @returns {string|null} The kommune's name, or null when the address carries no Danish postcode.
 */
export function kommuneOfAddress(address) {
  const matches = [...String(address ?? '').matchAll(POSTCODE)];
  // The last one: a postcode comes after the street.
  for (const match of matches.reverse()) {
    const kommune = kommuneOfPostcode(match[1]);
    if (kommune) return kommune.name;
  }
  return null;
}
