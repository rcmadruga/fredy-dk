/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, expect, it } from 'vitest';

import { keyAction, swipeAction } from '../../ui/src/services/roulette/gestures.js';

describe('the keys and swipes of the roulette', () => {
  const press = (key, extra = {}) => keyAction({ key, target: { closest: () => null }, ...extra }, 4);

  it('answers with the arrows and picks reasons by number', () => {
    expect(press('ArrowLeft')).toEqual({ action: 'dislike' });
    expect(press('ArrowRight')).toEqual({ action: 'like' });
    expect(press('1')).toEqual({ action: 'reason', index: 0 });
    expect(press('4')).toEqual({ action: 'reason', index: 3 });
    expect(press('5')).toBeNull();
    expect(press('a')).toBeNull();
  });

  it('keeps out of the way of typing, shortcuts and a held key', () => {
    expect(press('ArrowLeft', { target: { closest: () => ({}) } })).toBeNull();
    expect(press('ArrowLeft', { altKey: true })).toBeNull();
    expect(press('ArrowRight', { repeat: true })).toBeNull();
  });

  it('tells a swipe from a tap and from scrolling', () => {
    expect(swipeAction({ x: 200, y: 100 }, { x: 80, y: 110 })).toBe('dislike');
    expect(swipeAction({ x: 80, y: 100 }, { x: 200, y: 110 })).toBe('like');
    expect(swipeAction({ x: 80, y: 100 }, { x: 90, y: 100 })).toBeNull();
    expect(swipeAction({ x: 80, y: 100 }, { x: 180, y: 300 })).toBeNull();
  });
});
