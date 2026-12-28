/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, it } from 'vitest';

import { REASONS } from '../../lib/services/roulette/reasons.js';
import * as serverMargin from '../../lib/utils/exploreMargin.js';
import { MAX_AREA_KM, MAX_MARGIN_PERCENT, withMarginChange } from '../../ui/src/services/jobs/exploreMargin.js';
import { keyAction, swipeAction } from '../../ui/src/services/roulette/gestures.js';
import {
  biggestDifference,
  describeOutside,
  describeSuggestion,
  reasonLabel,
} from '../../ui/src/services/roulette/rouletteText.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const english = JSON.parse(fs.readFileSync(path.join(here, '../../ui/src/locales/en.json'), 'utf-8'));

/** The real English texts. A key that is missing, or a placeholder nobody filled, fails the test. */
const t = (key, vars = {}) => {
  expect(english, key).toHaveProperty([key]);
  return english[key].replace(/\{\{(\w+)\}\}/g, (_match, name) => {
    expect(vars[name], `${name} in ${key}`).toBeDefined();
    return String(vars[name]);
  });
};
const env = { t, locale: 'en' };

const suggestion = (extra) => ({
  kind: 'score_target',
  target: 'work.commute',
  userId: 'ana',
  jobName: 'Houses',
  source: 'rules',
  people: [{ name: 'ana', isMe: true }],
  diff: { changes: [{ type: 'target', key: 'work.commute', field: 'worst', unit: 'min', from: 60, to: 42 }] },
  evidence: { code: 'reasonTarget', flagged: 6, count: 4, reason: 'tooFar' },
  ...extra,
});

describe('the words of the roulette', () => {
  it('has a text for every built-in reason and leaves a custom one as it is', () => {
    for (const reason of REASONS) expect(reasonLabel(reason, t)).toBe(english[`roulette.reason.${reason}`]);
    expect(reasonLabel('dark', t)).toBe('dark');
  });

  it('names each limit a card misses, and never calls it 0 %', () => {
    expect(
      describeOutside(
        [
          { limit: 'maxPrice', value: 6720000, by: 0.12 },
          { limit: 'minSize', value: 99.8, by: 0.002 },
          { limit: 'area', value: 1.24, by: 0.06 },
        ],
        env,
      ),
    ).toBe('12% over max price · 1% under min size · 1.2 km outside your area');
  });

  it('names the group two people see most differently', () => {
    const member = (name, isMe, work, area) => ({
      name,
      isMe,
      score: {
        groups: [
          { id: 'work', score: work },
          { id: 'area', score: area },
        ],
      },
    });
    expect(biggestDifference([member('ana', true, 40, 60), member('bo', false, 75, 45)])).toMatchObject({
      group: 'work',
      mine: 40,
      theirs: 75,
      name: 'bo',
    });
    expect(biggestDifference([member('ana', true, 40, 60), member('bo', false, 45, 61)])).toBeNull();
    expect(biggestDifference([{ name: 'ana', isMe: true, score: null }, member('bo', false, 1, 1)])).toBeNull();
  });

  it('says what a personal score suggestion changes, and why', () => {
    const text = describeSuggestion(suggestion(), env);
    expect(text.tags).toEqual(['Houses', 'Only for you']);
    expect(text.changes).toHaveLength(1);
    expect(text.changes[0].from).toContain('60');
    expect(text.changes[0].to).toContain('42');
    expect(text.evidence).toContain('4 of the 6 listings');
    expect(text.evidence).toContain('Too far');
    expect(text.people).toBeNull();
  });

  it('names whose ratings are behind a change that concerns everybody', () => {
    const text = describeSuggestion(
      suggestion({
        kind: 'filter',
        target: 'maxPrice',
        userId: null,
        people: [
          { name: 'ana', isMe: true },
          { name: 'bo', isMe: false },
        ],
        diff: {
          changes: [{ type: 'limit', key: 'maxPrice', unit: 'money', currency: 'DKK', from: 6000000, to: 6600000 }],
        },
        evidence: { code: 'likedOutside', homes: 3, furthest: 0.1 },
      }),
      env,
    );
    expect(text.title).toBe('Raise the max price for Houses');
    expect(text.people).toBe('Ratings by: You and bo.');
    expect(text.evidence).toContain('10%');
    expect(text.changes[0].to).toMatch(/6[.,]600[.,]000/);
  });

  it.each([
    [
      'score_weight',
      'work',
      [{ type: 'group', key: 'work', from: 1, to: 1.5 }],
      { code: 'recurringTag', count: 3, tag: 'x' },
    ],
    [
      'excluded_location',
      'x',
      [{ type: 'place', from: null, to: '2600' }],
      { code: 'reasonPlace', count: 4, reason: 'badArea', place: '2600' },
    ],
    ['new_job', 'draft:1', [{ type: 'job', from: null, to: 'Small houses' }], { code: 'likedHomes', count: 5 }],
    [
      'reason_chip',
      'dark',
      [{ type: 'reason', from: null, to: 'dark' }],
      { code: 'recurringTag', count: 3, tag: 'dark' },
    ],
    ['filter', 'draft:1', [{ type: 'limit', key: 'minRooms', from: null, to: 3 }], { code: 'likedHomes', count: 5 }],
  ])('has every text a %s suggestion needs', (kind, target, changes, evidence) => {
    const text = describeSuggestion(suggestion({ kind, target, diff: { changes }, evidence }), env);
    for (const part of [text.title, text.evidence, text.changes[0].name, text.changes[0].to]) {
      expect(part).toBeTruthy();
    }
  });
});

describe('the keys and swipes of the roulette', () => {
  const press = (key, extra = {}) => keyAction({ key, target: { closest: () => null }, ...extra }, 6);

  it('answers with the arrows and picks reasons by number', () => {
    expect(press('ArrowLeft')).toEqual({ action: 'pass' });
    expect(press('ArrowRight')).toEqual({ action: 'explore' });
    expect(press('1')).toEqual({ action: 'reason', index: 0 });
    expect(press('6')).toEqual({ action: 'reason', index: 5 });
    expect(press('7')).toBeNull();
    expect(press('a')).toBeNull();
  });

  it('keeps out of the way of typing, shortcuts and a held key', () => {
    expect(press('ArrowLeft', { target: { closest: () => ({}) } })).toBeNull();
    expect(press('ArrowLeft', { altKey: true })).toBeNull();
    expect(press('ArrowRight', { repeat: true })).toBeNull();
  });

  it('tells a swipe from a tap and from scrolling', () => {
    expect(swipeAction({ x: 200, y: 100 }, { x: 80, y: 110 })).toBe('pass');
    expect(swipeAction({ x: 80, y: 100 }, { x: 200, y: 110 })).toBe('explore');
    expect(swipeAction({ x: 80, y: 100 }, { x: 90, y: 100 })).toBeNull();
    expect(swipeAction({ x: 80, y: 100 }, { x: 180, y: 300 })).toBeNull();
  });
});

describe('the exploration margin in the job form', () => {
  it('shares its bounds with the server', () => {
    expect(MAX_MARGIN_PERCENT).toBe(serverMargin.MAX_MARGIN * 100);
    expect(MAX_AREA_KM).toBe(serverMargin.MAX_AREA_KM);
  });

  it('drops a cleared field, and is no margin once all are', () => {
    expect(withMarginChange(null, 'price', 0.1)).toEqual({ price: 0.1 });
    expect(withMarginChange({ price: 0.1, size: 0.2 }, 'size', 0)).toEqual({ price: 0.1 });
    expect(withMarginChange({ price: 0.1 }, 'price', NaN)).toBeNull();
  });
});
