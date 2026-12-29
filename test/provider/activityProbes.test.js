/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { getProviders } from '../../lib/utils.js';
import { PROBE_RATE_LIMITED } from '../../lib/services/listings/activeProbeBackoff.js';

const root = (await import('node:path')).resolve('.');

let fetchMock;

/**
 * Load a provider whose probe asks through node-fetch, with the network and the waits replaced.
 *
 * @param {string} id
 * @returns {Promise<Function>} The provider's `activityProbe`.
 */
async function loadProbe(id) {
  vi.resetModules();
  fetchMock = vi.fn();
  vi.doMock('node-fetch', () => ({ default: fetchMock }));
  vi.doMock(root + '/lib/utils.js', async (importOriginal) => ({ ...(await importOriginal()), sleep: async () => {} }));
  return (await import(`${root}/lib/provider/${id}.js`)).config.activityProbe;
}

/**
 * @param {number} status
 * @param {{location?: string, body?: string}} [options]
 */
const answer = (status, { location = null, body = '' } = {}) => ({
  status,
  headers: { get: (name) => (name.toLowerCase() === 'location' ? location : null) },
  text: async () => body,
});

afterEach(() => {
  vi.doUnmock('node-fetch');
  vi.doUnmock(root + '/lib/utils.js');
  vi.unstubAllGlobals();
});

/**
 */
describe('every provider', () => {
  it('has a probe, or its deleted ads stay online forever', async () => {
    const without = (await getProviders())
      .filter(({ config }) => config.activityProbe == null && config.browserActivityProbe == null)
      .map(({ metaInformation }) => metaInformation.id);
    expect(without).toEqual([]);
  });
});

/**
 * What the portals answered for ads that were online and for ads that were not, on 2026-12-22. Before
 * that date every "gone" of the redirecting portals counted as "no answer", and so did every "online"
 * of immo.swp.de and Regionalimmobilien24.
 */
describe('activityProbe() of portals that redirect', () => {
  it.each([
    [
      'lejebolig',
      'https://www.lejebolig.dk/lejebolig/1889904/rakkehus-',
      301,
      'https://www.lejebolig.dk/lejebolig/1889904/raekkehus-paa-kornblomstens-kvarter',
    ],
    [
      'immoswp',
      'https://immo.swp.de/immobilien/HBFXFT',
      302,
      'https://immo.swp.de/immobilien/attraktive-2-zimmer-wohnung-mit-balkon-erstbezug-nach-kernsanierung-HBFXFT',
    ],
    [
      'regionalimmobilien24',
      'https://www.regionalimmobilien24.de/rostock/kaufen/haus/562786022/',
      308,
      '/kaufen/haus/562786022',
    ],
    [
      'gratka',
      'https://gratka.pl/nieruchomosci/dom-krakow-zabierzow/ob/49520419',
      301,
      '/nieruchomosci/dom-krakowski-zabierzow-olszanicka/ob/49520419',
    ],
    [
      'domiporta',
      'https://www.domiporta.pl/nieruchomosci/dom-krakow/157051030',
      301,
      '/nieruchomosci/sprzedam-dom-krakow-swoszowice-wyrwa-108m2/157051030',
    ],
    // The one that was archived after it was renamed.
    [
      'otodom',
      'https://www.otodom.pl/pl/oferta/solidny-standard-wykonczenia-domu-z-zadbanym-ogrodem-191-m2-ID4DxHy',
      308,
      '/pl/oferta/solidny-standard-wykonczenia-domu-z-zadbanym-ogrodem-6-pok-ID4DxHy',
    ],
  ])('%s: the same ad under another address is judged there', async (id, link, status, location) => {
    const activityProbe = await loadProbe(id);
    const moved = answer(status, { location });
    fetchMock.mockResolvedValueOnce(moved).mockResolvedValueOnce(answer(200));
    await expect(activityProbe(link)).resolves.toBe(1);

    fetchMock.mockResolvedValueOnce(moved).mockResolvedValueOnce(answer(410));
    await expect(activityProbe(link)).resolves.toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it.each([
    [
      'engelVoelkers',
      'https://www.engelvoelkers.com/de/de/exposes/1c1c8dc7-e98e-555b-8c6c-059aedb314c6',
      308,
      '/de/de/immobilien/res/kaufen/wohnung/loft/berlin/berlin/mitte#showproperties',
    ],
    [
      'willhaben',
      'https://www.willhaben.at/iad/immobilien/d/mietwohnungen/wien/wien-1020-leopoldstadt/wohnung-978586977/',
      308,
      'https://www.willhaben.at/iad/immobilien/mietwohnungen/wien/wien-1020-leopoldstadt/?fromExpiredAdId=978586977',
    ],
    [
      'imaxx',
      'https://www.imaxx.de/immobilien/wohnung-eigentumswohnung-penthousewohnung-in-buseck-kaufen-48712/',
      301,
      'https://www.imaxx.de/immobilien-ort/buseck/',
    ],
    ['gratka', 'https://gratka.pl/nieruchomosci/dom-krakow-nowa-huta/ob/49415797', 301, '/nieruchomosci/domy/krakow'],
    ['domiporta', 'https://www.domiporta.pl/nieruchomosci/sprzedam-dom-krakow/977777777', 301, '/nieruchomosci'],
  ])('%s: a redirect to a search means gone', async (id, link, status, location) => {
    const activityProbe = await loadProbe(id);
    fetchMock.mockResolvedValue(answer(status, { location }));

    await expect(activityProbe(link)).resolves.toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['immoswp', 'https://immo.swp.de/immobilien/HBFXFT', '/immobilien/andere-wohnung-HBFXFG'],
    ['regionalimmobilien24', 'https://www.regionalimmobilien24.de/rostock/kaufen/haus/562786022/', '/login'],
    ['engelVoelkers', 'https://www.engelvoelkers.com/de/de/exposes/1c1c8dc7-e98e-555b-8c6c-059aedb314c6', '/de/de'],
    ['willhaben', 'https://www.willhaben.at/iad/immobilien/d/mietwohnungen/wien/wohnung-978586977/', '/'],
    ['imaxx', 'https://www.imaxx.de/immobilien/wohnung-in-buseck-kaufen-48712/', '/wartung/'],
    ['gratka', 'https://gratka.pl/nieruchomosci/dom-krakow-nowa-huta/ob/49415797', '/logowanie'],
    ['domiporta', 'https://www.domiporta.pl/nieruchomosci/sprzedam-dom-krakow/977777777', '/logowanie'],
  ])('%s: any other target is no answer', async (id, link, location) => {
    const activityProbe = await loadProbe(id);
    fetchMock.mockResolvedValue(answer(301, { location }));

    await expect(activityProbe(link)).resolves.toBe(-1);
  });
});

describe('activityProbe() of portals that serve a deleted ad with a 200', () => {
  it.each([
    [
      'wgGesucht',
      'https://www.wg-gesucht.de/wg-zimmer-in-Duesseldorf-Pempelfort.8918965.html',
      '<h2>Die Anzeige in Düsseldorf ist deaktiviert.</h2><a data-auth_trigger_source="offer_deactivated_create_filter">',
      '<p>Mein altes Profil ist deaktiviert.</p>',
    ],
    [
      'einsAImmobilien',
      'https://www.1a-immobilienmarkt.de/expose/24612805.html',
      '<title>Dieses Objekt wird nicht mehr in der DB geführt. | 1A-Immobilienmarkt.de</title>',
      '<title>City-Apartment mit Aufzug</title>',
    ],
    [
      'domiporta',
      'https://www.domiporta.pl/nieruchomosci/sprzedam-dom-krakow/156998007',
      '<img src="/resources/image/ico/ico_x.svg" alt="To ogłoszenie jest już nieaktualne" />',
      '<h1>Sprzedam dom</h1>',
    ],
  ])('%s: the notice on the page decides', async (id, link, gone, online) => {
    const activityProbe = await loadProbe(id);
    fetchMock.mockResolvedValueOnce(answer(200, { body: gone })).mockResolvedValueOnce(answer(200, { body: online }));

    await expect(activityProbe(link)).resolves.toBe(0);
    await expect(activityProbe(link)).resolves.toBe(1);
  });

  it('otodom: an archived ad answers 410', async () => {
    const activityProbe = await loadProbe('otodom');
    fetchMock.mockResolvedValueOnce(answer(410)).mockResolvedValueOnce(answer(200));

    await expect(activityProbe('https://www.otodom.pl/pl/oferta/dom-ID4DHL0')).resolves.toBe(0);
    await expect(activityProbe('https://www.otodom.pl/pl/oferta/dom-ID4Eu5G')).resolves.toBe(1);
  });
});

describe('activityProbe() of portals that are asked through their api', () => {
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

  /**
   * @param {string} id
   * @param {() => Response|Promise<Response>} respond
   */
  async function probeWith(id, respond) {
    vi.resetModules();
    const fetch = vi.fn(async () => respond());
    vi.stubGlobal('fetch', fetch);
    return { activityProbe: (await import(`${root}/lib/provider/${id}.js`)).config.activityProbe, fetch };
  }

  describe('casa', () => {
    const LINK = 'https://www.casa.it/immobili/53711455/';

    it.each([
      ['online', () => json({ code: 200, status: 'SUCCESS', data: { listings: { listing_id: 53711455 } } }), 1],
      ['gone', () => json({ code: 404, status: 'FAIL', info: 'Property 53711455 not found', data: {} }, 404), 0],
      ['no answer when the endpoint itself is missing', () => json('Not Found', 404), -1],
      ['no answer for another advert', () => json({ data: { listings: { listing_id: 1 } } }), -1],
      ['no answer on an error', () => json({}, 500), -1],
      ['a rate limit', () => json({}, 429), PROBE_RATE_LIMITED],
      ['no answer without a network', () => Promise.reject(new TypeError('fetch failed')), -1],
    ])('answers %s', async (_, respond, expected) => {
      const { activityProbe, fetch } = await probeWith('casa', respond);
      await expect(activityProbe(LINK)).resolves.toBe(expected);
      expect(String(fetch.mock.calls[0][0])).toBe('https://esapi.casa.it/listings/v2/53711455');
    });

    it('asks nothing for a link without an id', async () => {
      const { activityProbe, fetch } = await probeWith('casa', () => json({}));
      await expect(activityProbe('https://www.casa.it/')).resolves.toBe(-1);
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  describe('flatfox', () => {
    const LINK = 'https://flatfox.ch/de/wohnung/8008-zurich/86651464/';

    it.each([
      ['online', () => json({ count: 1, results: [{ pk: 86651464, status: 'act' }] }), 1],
      ['gone', () => json({ count: 0, results: [] }), 0],
      ['no answer for a body it cannot read', () => json({ detail: 'maintenance' }), -1],
      ['no answer when refused', () => json({}, 403), -1],
      ['a rate limit', () => json({}, 429), PROBE_RATE_LIMITED],
      ['no answer without a network', () => Promise.reject(new TypeError('fetch failed')), -1],
    ])('answers %s', async (_, respond, expected) => {
      const { activityProbe, fetch } = await probeWith('flatfox', respond);
      await expect(activityProbe(LINK)).resolves.toBe(expected);
      expect(String(fetch.mock.calls[0][0])).toBe('https://flatfox.ch/api/v1/public-listing/?pk=86651464');
    });
  });
});

/**
 * The page of a let home redirects to an error page, so the list of vacant homes answers instead.
 * Measured on 2026-12-27.
 */
describe('activityProbe() of Danica Ejendomme', () => {
  const at = (caseNo) => `https://bolig.danicaejendomme.dk/hjem/ejendomsdetaljer?sagsnummer=${caseNo}`;
  const EDC = 'https://www.edc.dk/alle-boliger/kobenhavn/1';
  const vacancies = (list, total = list.length) => ({
    ok: true,
    json: async () => ({ Data: { List: list, PageInfo: { TotalRecords: total } } }),
  });
  const load = async (reply) => {
    const activityProbe = await loadProbe('danicaejendomme');
    const listFetch = vi.fn(reply);
    vi.stubGlobal('fetch', listFetch);
    return { activityProbe, listFetch };
  };

  it('goes by the list of vacant homes, read once for many adverts', async () => {
    const { activityProbe, listFetch } = await load(async () =>
      vacancies([{ CaseNo: '12160000121' }, { CaseNo: '2', PresentationUrl: EDC }]),
    );
    const answers = await Promise.all([at('12160000121'), EDC, at('12160000118')].map(activityProbe));
    expect(answers).toEqual([1, 1, 0]);
    expect(listFetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the portal fails', async () => ({ ok: false, status: 503 })],
    ['the network fails', async () => Promise.reject(new Error('offline'))],
    ['the list is empty', async () => vacancies([])],
    ['the list is longer than what was read', async () => vacancies([{ CaseNo: '1' }], 100000)],
  ])('gives no answer when %s', async (_, reply) => {
    const { activityProbe } = await load(reply);
    await expect(activityProbe(at('12160000118'))).resolves.toBe(-1);
  });
});

/**
 * A case's own address answers with a bot check, so the search of the postcode answers instead.
 * Measured on 2026-12-29.
 */
describe('activityProbe() of Boligsiden', () => {
  const at = (slug) => `https://www.boligsiden.dk/adresse/${slug}`;
  const HERE = 'nyborgvej-18-0-tv-5000-odense-c';
  const cases = (slugs, total = slugs.length) => ({
    ok: true,
    json: async () => ({ totalHits: total, cases: slugs.map((slug) => ({ slug, address: {} })) }),
  });
  const load = async (reply) => {
    const activityProbe = await loadProbe('boligsiden');
    const searchFetch = vi.fn(reply);
    vi.stubGlobal('fetch', searchFetch);
    return { activityProbe, searchFetch };
  };

  it('goes by the homes on sale in the postcode, read once for many adverts', async () => {
    const { activityProbe, searchFetch } = await load(async () => cases([HERE]));
    const answers = await Promise.all([at(HERE), at('nyborgvej-99-5000-odense-c')].map(activityProbe));
    expect(answers).toEqual([1, 0]);
    expect(searchFetch).toHaveBeenCalledTimes(1);
    expect(searchFetch.mock.calls[0][0]).toContain('zipCodes=5000&');
  });

  it('leaves an agent page alone, without asking', async () => {
    const { activityProbe, searchFetch } = await load(async () => cases([HERE]));
    await expect(activityProbe('https://www.edc.dk/sag/?sagsnr=50007074')).resolves.toBe(1);
    expect(searchFetch).not.toHaveBeenCalled();
  });

  it.each([
    ['the search fails', async () => ({ ok: false, status: 503 })],
    ['the network fails', async () => Promise.reject(new Error('offline'))],
    ['the search is empty', async () => cases([])],
    ['there is more than what was read', async () => cases(['x-1-5000-odense-c'], 100000)],
  ])('gives no answer when %s', async (_, reply) => {
    const { activityProbe } = await load(reply);
    await expect(activityProbe(at(HERE))).resolves.toBe(-1);
  });
});

/** What BoligPortal answered on 2026-12-29. */
describe('browserActivityProbe() of BoligPortal', () => {
  const link = 'https://www.boligportal.dk/lejligheder/hiller%C3%B8d/23m2-1-vaer-id-5671615';
  const rented = 'https://www.boligportal.dk/lejligheder/hiller%C3%B8d/?ad_rented_out_redirect=RENTED_OUT_APPROVED';
  const browserShowing = (status, url = link, title = 'Lejlighed') => ({
    newPage: async () => ({
      goto: async () => ({ status: () => status }),
      title: async () => title,
      url: () => url,
      close: async () => {},
    }),
  });

  it.each([
    ['is up', 200, link, 'Lejlighed', 1],
    ['was renamed', 200, 'https://www.boligportal.dk/lejligheder/aarhus/69m2-3-vaer-id-5671615', 'Lejlighed', 1],
    ['was removed', 404, link, 'Siden blev ikke fundet (404)', 0],
    ['is let', 200, rented, 'Lejligheder', 0],
    ['is behind a bot wall', 403, link, 'Just a moment...', -1],
  ])('an advert that %s', async (_, status, url, title, expected) => {
    const probe = await (await import(`${root}/lib/provider/boligportal.js`)).config.browserActivityProbe;
    await expect(probe(link, browserShowing(status, url, title))).resolves.toBe(expected);
  });
});
