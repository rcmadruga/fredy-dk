/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

/**
 * What a key means on the roulette page.
 *
 * Nothing while somebody types a note, holds a modifier, or has the focus on a control that uses the key
 * itself: Enter and the arrows belong to it then.
 *
 * @param {KeyboardEvent} event
 * @param {number} reasonCount
 * @returns {{action: 'pass'|'explore'|'skip'|'undo'}|{action: 'reason', index: number}|null}
 */
export function keyAction(event, reasonCount) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat) return null;
  if (
    event.target?.closest?.('input, textarea, select, [contenteditable="true"], [role="radiogroup"], [role="dialog"]')
  ) {
    return null;
  }
  switch (event.key) {
    case 'ArrowLeft':
      return { action: 'pass' };
    case 'ArrowRight':
      return { action: 'explore' };
    case 'ArrowDown':
      return { action: 'skip' };
    case 'Backspace':
      return { action: 'undo' };
    default: {
      const index = Number(event.key) - 1;
      return /^[1-9]$/.test(event.key) && index < reasonCount ? { action: 'reason', index } : null;
    }
  }
}

/** How far a finger has to move, in pixels, and how much more sideways than up or down. */
const SWIPE_DISTANCE = 80;
const SWIPE_RATIO = 1.5;

/**
 * What a finished touch meant.
 *
 * @param {{x: number, y: number}} from
 * @param {{x: number, y: number}} to
 * @returns {'pass'|'explore'|null} Null for a tap and for scrolling.
 */
export function swipeAction(from, to) {
  const dx = to.x - from.x;
  if (Math.abs(dx) < SWIPE_DISTANCE || Math.abs(dx) < SWIPE_RATIO * Math.abs(to.y - from.y)) return null;
  return dx < 0 ? 'pass' : 'explore';
}
