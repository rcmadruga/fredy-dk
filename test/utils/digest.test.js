/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, expect, it } from 'vitest';
import {
  digestTimeZone,
  duePeriod,
  latestPeriod,
  notifiesInstantly,
  readDigestConfig,
  stampSchedule,
} from '../../lib/utils/digest.js';

const CPH = 'Europe/Copenhagen';
const at = (iso) => Date.parse(iso);
const iso = (ms) => new Date(ms).toISOString();
const SUNDAY_9 = { weekday: 0, hour: 9 };

describe('utils/digest', () => {
  describe('readDigestConfig', () => {
    const valid = { weekday: 1, hour: 8, channelIds: ['a', 'a', 'b'], instant: false };

    it('takes null for no digest', () => {
      expect(readDigestConfig(null)).toEqual({ config: null, error: null });
    });

    it('drops repeated channels and what it does not know, scheduledSince included', () => {
      expect(readDigestConfig({ ...valid, scheduledSince: 5, other: 1 }).config).toEqual({
        weekday: 1,
        hour: 8,
        channelIds: ['a', 'b'],
        instant: false,
      });
    });

    it('keeps instant notifications on unless told otherwise', () => {
      expect(readDigestConfig({ ...valid, instant: undefined }).config.instant).toBe(true);
    });

    it.each([
      [[]],
      ['x'],
      [{ ...valid, weekday: 7 }],
      [{ ...valid, weekday: '1' }],
      [{ ...valid, hour: 24 }],
      [{ ...valid, hour: 8.5 }],
      [{ ...valid, channelIds: [] }],
      [{ ...valid, channelIds: [1] }],
    ])('refuses %j', (raw) => {
      const { config, error } = readDigestConfig(raw);
      expect(config).toBeNull();
      expect(error).toBeTruthy();
    });
  });

  it('keeps the stamp of a schedule that did not change, and renews it when it did', () => {
    const previous = { ...SUNDAY_9, channelIds: ['a'], instant: true, scheduledSince: 100 };
    expect(stampSchedule({ ...previous, channelIds: ['b'] }, previous, 500).scheduledSince).toBe(100);
    expect(stampSchedule({ ...previous, hour: 10 }, previous, 500).scheduledSince).toBe(500);
    expect(stampSchedule({ ...previous }, null, 500).scheduledSince).toBe(500);
    expect(stampSchedule(null, previous, 500)).toBeNull();
  });

  it('silences single notifications only for a job whose digest says so', () => {
    expect(notifiesInstantly(null)).toBe(true);
    expect(notifiesInstantly({ digestConfig: null })).toBe(true);
    expect(notifiesInstantly({ digestConfig: { instant: true } })).toBe(true);
    expect(notifiesInstantly({ digestConfig: { instant: false } })).toBe(false);
  });

  it('schedules in the zone of the working hours when there is a valid one', () => {
    expect(digestTimeZone({ workingHours: { timeZone: CPH } })).toBe(CPH);
    const own = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(digestTimeZone({ workingHours: { timeZone: 'Mars/Base' } })).toBe(own);
    expect(digestTimeZone(null)).toBe(own);
  });

  describe('latestPeriod', () => {
    // 27 December 2026 is a Sunday.
    it('ends at this week’s time once it has come', () => {
      const { from, to } = latestPeriod(SUNDAY_9, at('2026-12-27T08:00:00Z'), CPH);
      expect([iso(from), iso(to)]).toEqual(['2026-12-20T08:00:00.000Z', '2026-12-27T08:00:00.000Z']);
    });

    it('ends at last week’s time a second before', () => {
      const { to } = latestPeriod(SUNDAY_9, at('2026-12-27T07:59:59Z'), CPH);
      expect(iso(to)).toBe('2026-12-20T08:00:00.000Z');
    });

    it('goes by the weekday of the zone, not of UTC', () => {
      // 00:30 on Monday in Copenhagen is still Sunday in UTC.
      const { to } = latestPeriod({ weekday: 1, hour: 0 }, at('2026-12-27T23:30:00Z'), CPH);
      expect(iso(to)).toBe('2026-12-27T23:00:00.000Z');
    });

    it('stays at the same wall time across a clock change, without a gap', () => {
      // Summer time begins on 28 March 2027.
      const before = latestPeriod(SUNDAY_9, at('2027-03-27T12:00:00Z'), CPH);
      const after = latestPeriod(SUNDAY_9, at('2027-03-28T12:00:00Z'), CPH);
      expect(iso(before.to)).toBe('2027-03-21T08:00:00.000Z');
      expect(iso(after.to)).toBe('2027-03-28T07:00:00.000Z');
      expect(after.from).toBe(before.to);
    });

    it('still finds a time in the hour the clocks skip', () => {
      const { to } = latestPeriod({ weekday: 0, hour: 2 }, at('2027-03-28T12:00:00Z'), CPH);
      expect(Math.abs(to - at('2027-03-28T01:00:00Z'))).toBeLessThanOrEqual(60 * 60 * 1000);
    });
  });

  describe('duePeriod', () => {
    const now = at('2026-12-27T10:00:00Z');
    const slot = at('2026-12-27T08:00:00Z');
    const config = { ...SUNDAY_9, scheduledSince: at('2026-12-01T00:00:00Z') };

    it('is due until it was sent, also when Fredy was down at the time', () => {
      expect(duePeriod(config, null, now, CPH)?.to).toBe(slot);
      expect(duePeriod(config, slot - 7 * 86400000, now, CPH)?.to).toBe(slot);
      expect(duePeriod(config, slot, now, CPH)).toBeNull();
    });

    it('is not due for a time that had passed when the schedule was chosen', () => {
      expect(duePeriod({ ...config, scheduledSince: slot + 1 }, null, now, CPH)).toBeNull();
    });
  });
});
