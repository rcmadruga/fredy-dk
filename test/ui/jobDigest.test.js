/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { describe, expect, it } from 'vitest';
import { defaultDigest, digestToSave, hourOptions, weekdayOptions } from '../../ui/src/services/jobs/digest.js';
import { readDigestConfig } from '../../lib/utils/digest.js';

describe('job form: weekly digest', () => {
  it('starts with the job’s channels, as something the server takes', () => {
    const digest = defaultDigest(['c1']);
    expect(readDigestConfig(digest)).toEqual({ config: digest, error: null });
  });

  it('names the weekdays with the numbers the server counts them by, Monday first', () => {
    const options = weekdayOptions('en-GB');
    expect(options[0]).toEqual({ value: 1, label: 'Monday' });
    expect(options.at(-1)).toEqual({ value: 0, label: 'Sunday' });
  });

  it('offers every hour', () => {
    expect(hourOptions('de-DE')).toHaveLength(24);
    expect(hourOptions('de-DE')[9]).toEqual({ value: 9, label: expect.stringMatching(/^0?9:00$/) });
  });

  it('saves no channel that is gone', () => {
    expect(digestToSave(defaultDigest(['c1', 'gone']), [{ id: 'c1' }]).channelIds).toEqual(['c1']);
    expect(digestToSave(null, [])).toBeNull();
  });
});
