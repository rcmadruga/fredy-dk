/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { useState } from 'react';
import { Button, Select, Switch, Toast } from '@douyinfe/semi-ui-19';
import { IconSend } from '@douyinfe/semi-icons';

import AdminField from '../../../admin/components/AdminField.jsx';
import { errorMessage, xhrPost } from '../../../../services/xhr';
import { useLocale, useTranslation } from '../../../../services/i18n/i18n.jsx';
import { defaultDigest, hourOptions, weekdayOptions } from '../../../../services/jobs/digest.js';
import './digestSettings.less';

/**
 * A job's weekly digest: whether there is one, when it goes out, through which channels, and whether
 * the job still notifies about every listing at once beside it.
 *
 * @param {Object} props
 * @param {import('../../../../services/jobs/digest.js').DigestConfig|null} props.value
 * @param {(next: Object|null) => void} props.onChange Called with `null` for no digest.
 * @param {Array<{id: string, name: string}>} props.channels Every channel this user may send through.
 * @param {string[]} props.jobChannelIds The job's own channels, which a new digest starts with.
 * @param {string|null} props.jobId Null for a job that is not stored yet, which has nothing to send.
 * @returns {React.ReactElement}
 */
export default function DigestSettings({ value, onChange, channels, jobChannelIds, jobId }) {
  const t = useTranslation();
  const locale = useLocale();
  const [sending, setSending] = useState(false);

  const change = (part) => onChange({ ...value, ...part });
  // A channel deleted or no longer shared drops out here, as it does from the job's channel table.
  const channelIds = (value?.channelIds ?? []).filter((id) => channels.some((channel) => channel.id === id));

  const sendNow = async () => {
    setSending(true);
    try {
      const { json } = await xhrPost(`/api/jobs/${jobId}/digest`, { channelIds });
      if (json?.failed > 0) Toast.warning(t('jobs.mutation.digestSentPartly', { count: json.failed }));
      else Toast.success(t('jobs.mutation.digestSent'));
    } catch (error) {
      Toast.error(errorMessage(error, t('jobs.mutation.digestSendError')));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="jobMutation__rows">
      <AdminField label={t('jobs.mutation.digestEnabled')}>
        <Switch
          checked={value != null}
          onChange={(checked) => onChange(checked ? defaultDigest(jobChannelIds) : null)}
          aria-label={t('jobs.mutation.digestEnabled')}
        />
      </AdminField>

      {value != null && (
        <>
          <AdminField label={t('jobs.mutation.digestWhen')} help={t('jobs.mutation.digestWhenHelp')}>
            <span className="digestSettings__when">
              <span id="digestWeekdayLabel" hidden>
                {t('jobs.mutation.digestWeekday')}
              </span>
              <Select
                aria-labelledby="digestWeekdayLabel"
                className="digestSettings__weekday"
                dropdownClassName="jobMutation__dropdown"
                optionList={weekdayOptions(locale)}
                value={value.weekday}
                onChange={(weekday) => change({ weekday })}
              />
              <span id="digestHourLabel" hidden>
                {t('jobs.mutation.digestHour')}
              </span>
              <Select
                aria-labelledby="digestHourLabel"
                className="digestSettings__hour"
                dropdownClassName="jobMutation__dropdown"
                optionList={hourOptions(locale)}
                value={value.hour}
                onChange={(hour) => change({ hour })}
              />
            </span>
          </AdminField>

          <AdminField label={t('jobs.mutation.digestChannels')} labelId="digestChannelsLabel">
            <Select
              multiple
              aria-labelledby="digestChannelsLabel"
              className="digestSettings__channels"
              dropdownClassName="jobMutation__dropdown"
              placeholder={t('jobs.mutation.digestChannelsPlaceholder')}
              validateStatus={channelIds.length === 0 ? 'error' : 'default'}
              optionList={channels.map((channel) => ({ value: channel.id, label: channel.name }))}
              value={channelIds}
              onChange={(ids) => change({ channelIds: ids })}
            />
          </AdminField>

          <AdminField label={t('jobs.mutation.digestInstant')} help={t('jobs.mutation.digestInstantHelp')}>
            <Switch
              checked={value.instant}
              onChange={(instant) => change({ instant })}
              aria-label={t('jobs.mutation.digestInstant')}
            />
          </AdminField>

          {jobId != null && (
            <AdminField label={t('jobs.mutation.digestTry')} help={t('jobs.mutation.digestTryHelp')}>
              <Button icon={<IconSend />} loading={sending} disabled={channelIds.length === 0} onClick={sendNow}>
                {t('jobs.mutation.digestSendNow')}
              </Button>
            </AdminField>
          )}
        </>
      )}
    </div>
  );
}

DigestSettings.displayName = 'DigestSettings';
