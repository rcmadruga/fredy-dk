/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, expect, it } from 'vitest';
import { DIGEST_LANGUAGES, MAX_ITEMS, buildDigest } from '../../../lib/services/digest/digestContent.js';

const row = (id, over = {}) => ({
  id,
  title: `Home ${id}`,
  link: `https://example.com/${id}`,
  address: 'Nørregade 1',
  image_url: null,
  price: 2450000,
  currency: 'DKK',
  size: 80,
  rooms: 3,
  ...over,
});
const noData = { drops: [], gone: [], activeCount: 4, averagePerSqm: null };
const build = (over = {}) =>
  buildDigest({
    jobName: 'Odense',
    language: 'en',
    timeZone: 'Europe/Copenhagen',
    baseUrl: 'https://fredy.example',
    period: { from: Date.parse('2026-12-20T08:00:00Z'), to: Date.parse('2026-12-27T08:00:00Z') },
    fresh: [],
    data: noData,
    ...over,
  });

describe('buildDigest', () => {
  it('writes out a week', () => {
    const digest = build({
      fresh: [row('a', { score: { total: 81.6 }, travelTimes: [{ label: 'Work', car: { minutes: 12 } }] })],
      data: {
        drops: [{ row: row('b'), oldPrice: 2500000, newPrice: 2450000, changePercent: -2 }],
        gone: [row('c')],
        activeCount: 4,
        averagePerSqm: { now: 30100.4, before: 31000, currency: 'DKK' },
      },
    });
    expect(digest.title).toBe('Weekly digest: Odense');
    expect(digest.period).toBe('Dec 20 – Dec 27');
    expect(digest.summary).toEqual(['1 new, 4 on the market', 'Average 30.100 kr./m² (-2.9 % against last week)']);
    expect(digest.quiet).toBeNull();
    expect(digest.sections.map((section) => section.title)).toEqual([
      'New this week (1)',
      'Price drops (1)',
      'No longer online (1)',
    ]);
    expect(digest.sections[0].items[0]).toEqual({
      id: 'a',
      title: 'Home a',
      link: 'https://example.com/a',
      fredyUrl: 'https://fredy.example/#/listings/listing/a',
      image: null,
      facts: 'Score 82 · 2.450.000 kr. · 80 m² · 3 rooms · Nørregade 1',
      commute: 'Work: 12 min car',
    });
    expect(digest.sections[1].items[0].facts).toContain('2.500.000 kr. → 2.450.000 kr. (-2.0 %)');
  });

  it('names ten homes and counts the rest', () => {
    const [section] = build({ fresh: Array.from({ length: 13 }, (_, i) => row(String(i))) }).sections;
    expect(section.items).toHaveLength(MAX_ITEMS);
    expect(section.title).toBe('New this week (13)');
    expect(section.more).toBe('3 more');
  });

  it('says so when nothing happened', () => {
    const digest = build();
    expect(digest.sections).toEqual([]);
    expect(digest.quiet).toBe('Nothing new, no price drops and nothing gone this week.');
  });

  it('leaves out what a listing does not state, and the link into Fredy without a base url', () => {
    const [section] = build({
      baseUrl: '',
      fresh: [row('a', { title: null, price: null, size: null, rooms: null })],
    }).sections;
    expect(section.items[0]).toMatchObject({ title: 'Nørregade 1', facts: 'Nørregade 1', fredyUrl: null });
  });

  it.each(DIGEST_LANGUAGES)('fills every placeholder in %s', (language) => {
    const data = {
      drops: [{ row: row('b'), oldPrice: 2, newPrice: 1, changePercent: -50 }],
      gone: Array.from({ length: 12 }, (_, i) => row(`g${i}`)),
      activeCount: 4,
      averagePerSqm: { now: 1, before: 2, currency: 'DKK' },
    };
    const text = JSON.stringify(build({ language, fresh: [row('a', { score: { total: 5 } })], data }));
    expect(text).not.toMatch(/\{\w+\}|undefined|NaN/);
  });

  it('falls back to English', () => {
    expect(build({ language: 'xx' }).title).toBe('Weekly digest: Odense');
  });
});
