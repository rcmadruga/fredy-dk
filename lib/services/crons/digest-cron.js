/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import cron from 'node-cron';
import { skipInMaintenance } from '../storage/migration/maintenance.js';
import { sendDueDigests } from '../digest/digestService.js';
import logger from '../logger.js';

/**
 * Every full hour, which is as fine as a digest can be scheduled.
 *
 * The tick only looks for digests that are due, it is not itself the schedule: one missed because
 * Fredy was down goes out on the first tick after it is back.
 * @type {string}
 */
const DIGEST_CRON = '0 * * * *';

/** Whether a tick is still sending, because the channel may be slow. */
let running = false;

/**
 * Send the weekly digests that are due. Never throws.
 *
 * @returns {Promise<void>}
 */
export async function runDigests() {
  if (running) return;
  running = true;
  try {
    const sent = await sendDueDigests();
    if (sent > 0) logger.info(`Sent ${sent} weekly digest(s).`);
  } catch (error) {
    logger.error('Sending the weekly digests failed', error);
  } finally {
    running = false;
  }
}

/**
 * Schedule the weekly digests.
 *
 * @returns {void}
 */
export function initDigestCron() {
  cron.schedule(DIGEST_CRON, skipInMaintenance(runDigests));
}
