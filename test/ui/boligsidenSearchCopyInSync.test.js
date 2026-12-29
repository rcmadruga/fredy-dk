/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, it, expect } from 'vitest';
import * as backend from '../../lib/services/boligsiden/siteSearch.js';
import * as frontend from '../../ui/src/services/jobs/boligsidenSearch.js';

const URLS = [
  'https://www.boligsiden.dk/landsdel/koebenhavns-omegn/tilsalg/villa,raekkehus?areaMin=90',
  'boligsiden.dk/kommune/hoeje-taastrup/tilsalg?energyLabels=A,B&page=2',
  'https://www.boligsiden.dk/tilsalg',
  'https://www.boligsiden.dk/tilsalg?foo=1',
  'https://www.boligsiden.dk/tilsalg/slot',
  'https://api.boligsiden.dk/search/cases?zipCodes=5000',
  'not a url %',
];

describe('the two copies of the Boligsiden URL translation', () => {
  it.each(URLS)('agree on %s', (url) => {
    expect(frontend.siteSearchToApi(url)).toEqual(backend.siteSearchToApi(url));
  });
});
