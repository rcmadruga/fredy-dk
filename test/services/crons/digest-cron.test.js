/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ schedule: vi.fn(), send: vi.fn(), error: vi.fn() }));
vi.mock('node-cron', () => ({ default: { schedule: mocks.schedule } }));
vi.mock('../../../lib/services/digest/digestService.js', () => ({ sendDueDigests: mocks.send }));
vi.mock('../../../lib/services/logger.js', () => ({
  default: { debug: () => {}, info: () => {}, warn: () => {}, error: mocks.error },
}));
const { initDigestCron, runDigests } = await import('../../../lib/services/crons/digest-cron.js');

describe('services/crons/digest-cron', () => {
  beforeEach(() => Object.values(mocks).forEach((mock) => mock.mockReset()));

  it('looks for due digests every hour, and not on start', () => {
    initDigestCron();
    expect(mocks.schedule.mock.calls[0][0]).toBe('0 * * * *');
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('does not start a second run while one is sending', async () => {
    let finish;
    mocks.send.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const first = runDigests();
    await runDigests();
    expect(mocks.send).toHaveBeenCalledTimes(1);
    finish(0);
    await first;
  });

  it('survives a failure and runs again', async () => {
    mocks.send.mockRejectedValueOnce(new Error('database is locked')).mockResolvedValue(0);
    await runDigests();
    expect(mocks.error).toHaveBeenCalledTimes(1);
    await runDigests();
    expect(mocks.send).toHaveBeenCalledTimes(2);
  });
});
