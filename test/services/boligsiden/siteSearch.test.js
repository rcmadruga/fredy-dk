/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { siteSearchToApi } from '../../../lib/services/boligsiden/siteSearch.js';
import { providerListProblem } from '../../../lib/services/jobs/providerUrl.js';
import { config, metaInformation } from '../../../lib/provider/boligsiden.js';
import queryStringMutator from '../../../lib/services/queryStringMutator.js';

const SITE =
  'https://www.boligsiden.dk/landsdel/koebenhavns-omegn/tilsalg/villa,raekkehus?areaMin=90&numberOfRoomsMin=4';

const paramsOf = (url) => new URL(siteSearchToApi(url).apiUrl).searchParams;

describe('Boligsiden website URLs', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('turns a landsdel search into the API query', () => {
    expect(siteSearchToApi(SITE).apiUrl).toBe(
      'https://api.boligsiden.dk/search/cases?addressTypes=villa,terraced%20house&provinces=K%C3%B8benhavns%20omegn&areaMin=90&numberOfRoomsMin=4',
    );
  });

  it('reads a kommune, repeats list filters and leaves order and paging out', () => {
    const params = paramsOf(
      'boligsiden.dk/kommune/gentofte/tilsalg?zipCodes=2820,2860&page=3&sortBy=price&sortAscending=true',
    );
    expect(params.getAll('municipalities')).toEqual(['gentofte']);
    expect(params.getAll('zipCodes')).toEqual(['2820', '2860']);
    expect([...params.keys()]).toEqual(['municipalities', 'zipCodes', 'zipCodes']);
  });

  it.each([
    ['https://www.boligsiden.dk/tilsalg/villa?perAreaPriceMax=30000', 'param', 'perAreaPriceMax'],
    ['https://www.boligsiden.dk/tilsalg/slot', 'type', 'slot'],
    ['https://www.boligsiden.dk/landsdel/mars/tilsalg', 'path', '/landsdel/mars/tilsalg'],
    ['https://www.boligsiden.dk/adresse/vej-1-2820-gentofte', 'path', '/adresse/vej-1-2820-gentofte'],
  ])('refuses %s', (url, problem, detail) => {
    expect(siteSearchToApi(url)).toEqual({ apiUrl: null, problem, detail });
  });

  it('leaves an API URL alone', () => {
    expect(siteSearchToApi('https://api.boligsiden.dk/search/cases?zipCodes=5000')).toBeNull();
  });

  it('accepts both kinds of URL on a job, and says what it cannot read', () => {
    const meta = new Map([[metaInformation.id, metaInformation]]);
    const problem = (url) => providerListProblem([{ id: 'boligsiden', url }], meta);
    expect(problem(SITE)).toBeNull();
    expect(problem('https://api.boligsiden.dk/search/cases?zipCodes=5000')).toBeNull();
    expect(problem('https://www.boligsiden.dk/tilsalg?foo=1')).toContain('"foo"');
  });

  it('searches the API for a website URL, newest first', async () => {
    const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ cases: [] }) }));
    vi.stubGlobal('fetch', fetch);
    await config.getListings(queryStringMutator(SITE, config.sortByDateParam));

    const asked = new URL(fetch.mock.calls[0][0]);
    expect(asked.host).toBe('api.boligsiden.dk');
    expect(asked.searchParams.get('provinces')).toBe('Københavns omegn');
    expect(asked.searchParams.get('addressTypes')).toBe('villa,terraced house');
    expect(asked.searchParams.get('sortBy')).toBe('daysListed');
  });

  it('repeats a comma list in a hand-written API URL', async () => {
    const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ cases: [] }) }));
    vi.stubGlobal('fetch', fetch);
    await config.getListings('https://api.boligsiden.dk/search/cases?municipalities=gentofte,gladsaxe');
    expect(new URL(fetch.mock.calls[0][0]).searchParams.getAll('municipalities')).toEqual(['gentofte', 'gladsaxe']);
  });
});
