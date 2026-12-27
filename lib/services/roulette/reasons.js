/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { getUserSettings } from '../storage/settingsStorage.js';

/**
 * Why somebody said no, or what bothers them about a yes. The order is the order of the number keys.
 */
export const REASONS = Object.freeze(['tooExpensive', 'tooSmall', 'tooFar', 'badArea', 'notFun', 'tooMuchWork']);

/** The user setting holding the reasons a person added: plain words, shown as they are. */
export const CUSTOM_REASONS_SETTING = 'roulette_reasons';

/**
 * @param {string} userId
 * @returns {Promise<string[]>}
 */
export async function getCustomReasons(userId) {
  const stored = (await getUserSettings(userId))[CUSTOM_REASONS_SETTING];
  return Array.isArray(stored) ? stored.filter((reason) => typeof reason === 'string') : [];
}
