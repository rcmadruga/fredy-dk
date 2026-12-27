/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { formatPrice } from '../../utils/formatListing.js';
import { formatTravelTimes } from '../../utils/formatTravelTimes.js';

/**
 * The words of a digest: the week's numbers turned into sections of finished strings in the job
 * owner's language, so that no notification adapter has to know a language or a currency.
 */

/** How many homes a section names. The rest are counted. */
export const MAX_ITEMS = 10;

/** A language without a table here falls back to English, as the rest of the notifications do. */
const LABELS = {
  en: {
    title: 'Weekly digest',
    fresh: 'New this week',
    drops: 'Price drops',
    gone: 'No longer online',
    more: '{n} more',
    counts: '{fresh} new, {active} on the market',
    average: 'Average {price}/m²',
    averageChange: 'Average {price}/m² ({change} against last week)',
    score: 'Score {n}',
    rooms: '{n} rooms',
    quiet: 'Nothing new, no price drops and nothing gone this week.',
  },
  da: {
    title: 'Ugens overblik',
    fresh: 'Nye i denne uge',
    drops: 'Prisfald',
    gone: 'Ikke længere online',
    more: '{n} mere',
    counts: '{fresh} nye, {active} på markedet',
    average: 'Gennemsnit {price}/m²',
    averageChange: 'Gennemsnit {price}/m² ({change} i forhold til sidste uge)',
    score: 'Score {n}',
    rooms: '{n} værelser',
    quiet: 'Intet nyt, ingen prisfald og intet forsvundet i denne uge.',
  },
  de: {
    title: 'Wochenüberblick',
    fresh: 'Neu in dieser Woche',
    drops: 'Preissenkungen',
    gone: 'Nicht mehr online',
    more: '{n} weitere',
    counts: '{fresh} neu, {active} auf dem Markt',
    average: 'Durchschnitt {price}/m²',
    averageChange: 'Durchschnitt {price}/m² ({change} gegenüber letzter Woche)',
    score: 'Score {n}',
    rooms: '{n} Zimmer',
    quiet: 'Diese Woche nichts Neues, keine Preissenkungen und nichts verschwunden.',
  },
  es: {
    title: 'Resumen semanal',
    fresh: 'Nuevos esta semana',
    drops: 'Bajadas de precio',
    gone: 'Ya no están en línea',
    more: '{n} más',
    counts: '{fresh} nuevos, {active} en el mercado',
    average: 'Media {price}/m²',
    averageChange: 'Media {price}/m² ({change} frente a la semana pasada)',
    score: 'Puntuación {n}',
    rooms: '{n} habitaciones',
    quiet: 'Esta semana no hay anuncios nuevos, bajadas de precio ni anuncios retirados.',
  },
  fr: {
    title: 'Résumé de la semaine',
    fresh: 'Nouveautés de la semaine',
    drops: 'Baisses de prix',
    gone: 'Plus en ligne',
    more: '{n} de plus',
    counts: '{fresh} nouvelles annonces, {active} sur le marché',
    average: 'Moyenne {price}/m²',
    averageChange: 'Moyenne {price}/m² ({change} par rapport à la semaine dernière)',
    score: 'Score {n}',
    rooms: '{n} pièces',
    quiet: 'Rien de nouveau, aucune baisse de prix et aucune annonce retirée cette semaine.',
  },
  it: {
    title: 'Riepilogo settimanale',
    fresh: 'Nuovi questa settimana',
    drops: 'Ribassi',
    gone: 'Non più online',
    more: 'altri {n}',
    counts: '{fresh} nuovi, {active} sul mercato',
    average: 'Media {price}/m²',
    averageChange: 'Media {price}/m² ({change} rispetto alla settimana scorsa)',
    score: 'Punteggio {n}',
    rooms: '{n} locali',
    quiet: 'Questa settimana nessuna novità, nessun ribasso e nessun annuncio rimosso.',
  },
  tr: {
    title: 'Haftalık özet',
    fresh: 'Bu hafta yeni',
    drops: 'Fiyat düşüşleri',
    gone: 'Artık yayında değil',
    more: '{n} tane daha',
    counts: '{fresh} yeni, {active} piyasada',
    average: 'Ortalama {price}/m²',
    averageChange: 'Ortalama {price}/m² (geçen haftaya göre {change})',
    score: 'Puan {n}',
    rooms: '{n} oda',
    quiet: 'Bu hafta yeni ilan, fiyat düşüşü veya yayından kalkan ilan yok.',
  },
};

/** The languages with a table of their own. */
export const DIGEST_LANGUAGES = Object.keys(LABELS);

/**
 * @param {string} template
 * @param {Record<string, string|number>} values
 * @returns {string}
 */
const fill = (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => String(values[key]));

/**
 * @param {number} percent
 * @returns {string} Signed, with one decimal.
 */
const signedPercent = (percent) => `${percent < 0 ? '-' : '+'}${Math.abs(percent).toFixed(1)} %`;

/**
 * @typedef {Object} DigestItem
 * @property {string} id
 * @property {string} title
 * @property {string|null} link The advert.
 * @property {string|null} fredyUrl The listing in Fredy, when a base url is configured.
 * @property {string|null} image
 * @property {string} facts Price, size and the like on one line.
 * @property {string|null} commute
 */

/**
 * @typedef {Object} DigestSection
 * @property {'new'|'priceDrops'|'gone'} kind
 * @property {string} title Carries the count.
 * @property {DigestItem[]} items At most {@link MAX_ITEMS}.
 * @property {string|null} more "12 more", when there are.
 */

/**
 * @typedef {Object} Digest
 * @property {string} title
 * @property {string} jobName
 * @property {string} period
 * @property {string[]} summary The numbers of the week, a line each.
 * @property {DigestSection[]} sections Only those with something in them.
 * @property {string|null} quiet The sentence for a week in which nothing happened.
 */

/**
 * Put a week into words.
 *
 * @param {Object} params
 * @param {string} params.jobName
 * @param {string} params.language The job owner's interface language.
 * @param {string} params.timeZone
 * @param {string} [params.baseUrl]
 * @param {{from: number, to: number}} params.period
 * @param {Object[]} params.fresh The new listings, best first.
 * @param {import('./digestData.js').DigestData} params.data
 * @returns {Digest}
 */
export function buildDigest({ jobName, language, timeZone, baseUrl, period, fresh, data }) {
  const known = Object.hasOwn(LABELS, language);
  const labels = known ? LABELS[language] : LABELS.en;
  const day = new Intl.DateTimeFormat(known ? language : 'en', { day: 'numeric', month: 'short', timeZone });

  const item = (row, facts, commute = null) => ({
    id: row.id,
    title: row.title || row.address || row.link || row.id,
    link: row.link ?? null,
    fredyUrl: baseUrl ? `${baseUrl}/#/listings/listing/${row.id}` : null,
    image: row.image_url ?? null,
    facts: facts.filter(Boolean).join(' · '),
    commute,
  });
  const home = (row) => [
    row.size != null ? `${row.size} m²` : null,
    row.rooms != null ? fill(labels.rooms, { n: row.rooms }) : null,
    row.address,
  ];
  const price = (row) => (row.price != null ? formatPrice(row.price, row.currency) : null);

  const section = (kind, title, entries, toItem) => ({
    kind,
    title: `${title} (${entries.length})`,
    items: entries.slice(0, MAX_ITEMS).map(toItem),
    more: entries.length > MAX_ITEMS ? fill(labels.more, { n: entries.length - MAX_ITEMS }) : null,
  });

  const sections = [
    section('new', labels.fresh, fresh, (row) =>
      item(
        row,
        [
          row.score?.total != null ? fill(labels.score, { n: Math.round(row.score.total) }) : null,
          price(row),
          ...home(row),
        ],
        formatTravelTimes(row.travelTimes, language),
      ),
    ),
    section('priceDrops', labels.drops, data.drops, ({ row, oldPrice, newPrice, changePercent }) =>
      item(row, [
        `${formatPrice(oldPrice, row.currency)} → ${formatPrice(newPrice, row.currency)} (${signedPercent(changePercent)})`,
        ...home(row),
      ]),
    ),
    section('gone', labels.gone, data.gone, (row) => item(row, [price(row), ...home(row)])),
  ].filter(({ items }) => items.length > 0);

  const summary = [fill(labels.counts, { fresh: fresh.length, active: data.activeCount })];
  if (data.averagePerSqm != null) {
    const { now, before, currency } = data.averagePerSqm;
    const average = formatPrice(Math.round(now), currency);
    summary.push(
      before == null
        ? fill(labels.average, { price: average })
        : fill(labels.averageChange, { price: average, change: signedPercent(((now - before) / before) * 100) }),
    );
  }

  return {
    title: `${labels.title}: ${jobName}`,
    jobName,
    period: `${day.format(period.from)} – ${day.format(period.to)}`,
    summary,
    sections,
    quiet: sections.length === 0 ? labels.quiet : null,
  };
}
