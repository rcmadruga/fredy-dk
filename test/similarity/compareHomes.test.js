/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, expect, it } from 'vitest';
import { compareHomes } from '../../lib/services/similarity-check/listingFingerprint.js';

const COPY =
  'Velholdt villa med have mod syd, nyt køkken fra 2021 og kort afstand til skole, station og skov. ' +
  'Huset har fire værelser, to badeværelser og en stor garage med værksted.';

const villa = {
  jobId: 'job-1',
  provider: 'boligsiden',
  title: 'Villa ved skoven',
  address: 'Bakkegade 23, 3400 Hillerød',
  size: 120,
  rooms: 4,
};
const compare = (a, b) => compareHomes({ ...villa, ...a }, { ...villa, ...b });

describe('compareHomes', () => {
  it('is sure about one door on two portals, whatever the headline', () => {
    expect(compare({}, { provider: 'boligportal', title: 'Skønt familiehus' })).toBe('same');
  });

  it('is sure about one door on one portal when the text agrees, and says "door" when not', () => {
    expect(compare({}, {})).toBe('same');
    expect(compare({ description: COPY }, { title: 'Skønt familiehus', description: COPY })).toBe('same');
    expect(compare({}, { title: 'Skønt familiehus' })).toBe('door');
  });

  it.each([
    ['another house number', { address: 'Bakkegade 25, 3400 Hillerød' }],
    ['another postcode', { address: 'Bakkegade 23, 2300 København S' }],
    ['another size', { size: 130 }],
    ['another room count', { rooms: 3 }],
    ['no size', { size: null }],
  ])('refuses %s', (_, other) => {
    expect(compare({ description: COPY }, { description: COPY, ...other })).toBeNull();
  });

  it('refuses another floor of the same house', () => {
    const at = (floor) => ({ address: `Bakkegade 23, ${floor}, 3400 Hillerød`, description: COPY });
    expect(compare(at('1. tv'), at('2. tv'))).toBeNull();
  });
});
