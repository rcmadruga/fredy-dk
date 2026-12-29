/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { Banner, InputNumber, Switch } from '@douyinfe/semi-ui-19';

import { useTranslation } from '../../../../services/i18n/i18n.jsx';
import {
  coversEveryListing,
  DEFAULT_RADAR,
  RADAR_BOUNDS,
  withRadarChange,
} from '../../../../services/jobs/radarConfig.js';
import './radarConfig.less';

/**
 * One line of the card: what it does on the left, its control on the right.
 *
 * @param {{label: string, hint: string, children: React.ReactNode}} props
 * @returns {React.ReactElement}
 */
function Row({ label, hint, children }) {
  return (
    <div className="radarConfig__row">
      <div className="radarConfig__target">
        <span className="radarConfig__label">{label}</span>
        <span className="radarConfig__hint">{hint}</span>
      </div>
      {children}
    </div>
  );
}

/**
 * Which price drops this search reports, and whether it reports homes that come back.
 *
 * Off is the default and means every price change is reported, so the settings only appear once the
 * radar is on.
 *
 * @param {Object} props
 * @param {{watched: boolean, minScore: number|null, minDropPct: number|null, backOnMarket: boolean}|null} props.value
 * @param {(next: Object|null) => void} props.onChange - Called with `null` when it is switched off.
 * @param {boolean} props.priceChecksOff - Whether background price checks are known to be off for the
 *   instance. Only an admin can know.
 * @returns {React.ReactElement}
 */
export default function RadarConfig({ value, onChange, priceChecksOff }) {
  const t = useTranslation();
  const change = (patch) => onChange(withRadarChange(value, patch));

  /**
   * @param {'minScore'|'minDropPct'} key
   * @param {string} label
   * @param {string} placeholder
   * @param {string|null} suffix
   */
  const numberField = (key, label, placeholder, suffix = null) => (
    <InputNumber
      className="radarConfig__number"
      {...RADAR_BOUNDS[key]}
      hideButtons
      aria-label={label}
      value={value[key] ?? ''}
      placeholder={placeholder}
      suffix={suffix && <span className="radarConfig__unit">{suffix}</span>}
      onChange={(v) => change({ [key]: v })}
    />
  );

  return (
    <div className="radarConfig">
      <Row label={t('jobs.mutation.radarEnabledLabel')} hint={t('jobs.mutation.radarEnabledHint')}>
        <Switch
          checked={value != null}
          aria-label={t('jobs.mutation.radarEnabledLabel')}
          onChange={(on) => onChange(on ? { ...DEFAULT_RADAR } : null)}
        />
      </Row>

      {value != null && (
        <>
          <Row label={t('jobs.mutation.radarWatchedLabel')} hint={t('jobs.mutation.radarWatchedHint')}>
            <Switch
              checked={value.watched}
              aria-label={t('jobs.mutation.radarWatchedLabel')}
              onChange={(watched) => change({ watched })}
            />
          </Row>
          <Row label={t('jobs.mutation.radarScoreLabel')} hint={t('jobs.mutation.radarScoreHint')}>
            {numberField('minScore', t('jobs.mutation.radarScoreLabel'), t('jobs.mutation.radarScorePlaceholder'))}
          </Row>
          <Row label={t('jobs.mutation.radarDropLabel')} hint={t('jobs.mutation.radarDropHint')}>
            {numberField(
              'minDropPct',
              t('jobs.mutation.radarDropLabel'),
              t('jobs.mutation.priceChangePlaceholder'),
              '%',
            )}
          </Row>
          <Row label={t('jobs.mutation.radarBackLabel')} hint={t('jobs.mutation.radarBackHint')}>
            <Switch
              checked={value.backOnMarket}
              aria-label={t('jobs.mutation.radarBackLabel')}
              onChange={(backOnMarket) => change({ backOnMarket })}
            />
          </Row>
          {coversEveryListing(value) && <p className="radarConfig__hint">{t('jobs.mutation.radarEveryListing')}</p>}
          {priceChecksOff && (
            <Banner
              type="info"
              closeIcon={null}
              fullMode={false}
              description={t('jobs.mutation.radarPriceChecksOff')}
            />
          )}
        </>
      )}
    </div>
  );
}

RadarConfig.displayName = 'RadarConfig';
