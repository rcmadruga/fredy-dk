/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { formatListingPrice } from '../price/priceService.js';
import { formatMetricValue } from '../score/scoreDisplay.js';

/**
 * The words of the roulette: what a card says about a listing, and what a suggestion says about itself.
 * Pure functions of what the API sent. The server sends codes and figures, so a suggestion reads in the
 * language of whoever opens it.
 *
 * @typedef {Object} Env
 * @property {(key: string, vars?: Record<string, any>) => string} t
 * @property {string} locale
 */

/** The reasons the app comes with. Any other one is the person's own word. */
const BUILT_IN = new Set(['tooExpensive', 'tooSmall', 'tooFar', 'badArea', 'notFun', 'tooMuchWork']);

/**
 * @param {string} reason
 * @param {Env['t']} t
 * @returns {string}
 */
export const reasonLabel = (reason, t) => (BUILT_IN.has(reason) ? t(`roulette.reason.${reason}`) : reason);

/** @returns {string} A share as a whole percentage, e.g. `12 %`. */
const percent = (share, locale) =>
  new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(share);

/**
 * Which limits a card misses, e.g. "12% over max price".
 *
 * @param {Array<{limit: string, value: number, by: number}>} breaches
 * @param {Env} env
 * @returns {string}
 */
export function describeOutside(breaches, { t, locale }) {
  return breaches
    .map(({ limit, value, by }) =>
      t(`roulette.outside.${limit}`, {
        // A listing barely outside is not "0 %" outside.
        percent: percent(Math.max(by, 0.01), locale),
        km: new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value),
      }),
    )
    .join(' · ');
}

/**
 * The group two people see most differently, when it is worth saying.
 *
 * @param {Array<{isMe: boolean, name: string, score: Object|null}>} members
 * @param {number} [least] Points apart.
 * @returns {{group: string, mine: number, theirs: number, name: string}|null}
 */
export function biggestDifference(members, least = 10) {
  const mine = members.find((member) => member.isMe)?.score;
  let biggest = null;
  for (const { isMe, name, score } of members) {
    if (isMe || score == null || mine == null) continue;
    for (const group of score.groups) {
      const own = mine.groups.find((entry) => entry.id === group.id);
      if (own?.score == null || group.score == null) continue;
      const apart = Math.abs(own.score - group.score);
      if (apart >= least && apart > (biggest?.apart ?? 0)) {
        biggest = { group: group.id, mine: Math.round(own.score), theirs: Math.round(group.score), name, apart };
      }
    }
  }
  return biggest;
}

const groupName = (id, t) => t(`score.group.${id}`);
const metricName = (key, t) => t(`score.metric.${key}`);

/** @returns {string} A figure of a diff with its unit. */
function formatValue(value, change, { t, locale }) {
  if (value == null) return '–';
  if (typeof value === 'string') return value;
  if (change.unit === 'money') return formatListingPrice(value, locale, change.currency);
  if (change.type === 'group' || change.type === 'metric') {
    return new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);
  }
  return formatMetricValue(value, change.unit, { t, locale, currency: change.currency });
}

/** @returns {string} What a line of a diff is about. */
function changeName({ type, key, field, label }, t) {
  switch (type) {
    case 'target':
      return `${metricName(key, t)} · ${t(`roulette.change.${field}`)}`;
    case 'group':
      return `${groupName(key, t)} · ${t('roulette.change.weight')}`;
    case 'metric':
      return `${metricName(key, t)} · ${t('roulette.change.weight')}`;
    case 'limit':
      return t(`roulette.limit.${key}`, { label });
    default:
      return t(`roulette.change.${type}`);
  }
}

/** @returns {string} */
function titleOf({ kind, target, diff, jobName }, { t }) {
  const [first] = diff.changes;
  switch (kind) {
    case 'score_target':
      return t('roulette.suggestion.target', { metric: metricName(first.key, t) });
    case 'score_weight': {
      const name = first.type === 'group' ? groupName(first.key, t) : metricName(first.key, t);
      return t(first.to > first.from ? 'roulette.suggestion.weighMore' : 'roulette.suggestion.weighLess', { name });
    }
    case 'filter':
      return target.startsWith('draft:')
        ? t('roulette.suggestion.limits', { job: jobName })
        : t(`roulette.suggestion.${first.key}.${first.to > first.from ? 'up' : 'down'}`, { job: jobName });
    case 'excluded_location':
      return t('roulette.suggestion.place', { place: first.to, job: jobName });
    case 'new_job':
      return t('roulette.suggestion.job', { name: first.to });
    default:
      return t('roulette.suggestion.reason', { reason: first.to });
  }
}

/** @returns {string} */
function evidenceText({ evidence, diff }, env) {
  const { t, locale } = env;
  const [first] = diff.changes;
  return t(`roulette.evidence.${evidence.code}`, {
    ...evidence,
    reason: evidence.reason == null ? '' : reasonLabel(evidence.reason, t),
    group: evidence.group == null ? '' : groupName(evidence.group, t),
    percent: evidence.furthest == null ? '' : percent(evidence.furthest, locale),
    value: formatValue(first.to, first, env),
  });
}

/**
 * Everything a suggestion's card says.
 *
 * @param {Object} suggestion As `GET /api/roulette/proposals` returns it.
 * @param {Env} env
 * @returns {{title: string, tags: string[], source: string, changes: Array<{name: string, from: string|null, to: string}>, evidence: string, people: string|null}}
 */
export function describeSuggestion(suggestion, env) {
  const { t, locale } = env;
  const names = suggestion.people.map((person) => (person.isMe ? t('roulette.you') : person.name));
  return {
    title: titleOf(suggestion, env),
    tags: [suggestion.jobName, t(suggestion.userId == null ? 'roulette.shared' : 'roulette.onlyYou')].filter(Boolean),
    source: t(`roulette.source.${suggestion.source}`),
    changes: suggestion.diff.changes.map((change) => ({
      name: changeName(change, t),
      from: change.from == null ? null : formatValue(change.from, change, env),
      to: formatValue(change.to, change, env),
    })),
    evidence: evidenceText(suggestion, env),
    // Whose ratings stand behind a change that concerns everybody.
    people:
      suggestion.userId == null && names.length > 0
        ? t('roulette.ratingsBy', { names: new Intl.ListFormat(locale).format(names) })
        : null,
  };
}
