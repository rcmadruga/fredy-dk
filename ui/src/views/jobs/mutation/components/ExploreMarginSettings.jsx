/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { InputNumber } from '@douyinfe/semi-ui-19';

import { useTranslation } from '../../../../services/i18n/i18n.jsx';
import { MAX_AREA_KM, MAX_MARGIN_PERCENT, withMarginChange } from '../../../../services/jobs/exploreMargin.js';
import './pagingSettings.less';

/** The parts of a margin, as rows. A share is stored as 0.15 and typed as 15. */
const ROWS = [
  { key: 'price', max: MAX_MARGIN_PERCENT, step: 5, unit: '%', scale: 100 },
  { key: 'size', max: MAX_MARGIN_PERCENT, step: 5, unit: '%', scale: 100 },
  { key: 'areaKm', max: MAX_AREA_KM, step: 0.5, unit: 'km', scale: 1 },
];

/**
 * How far outside its filters a job keeps listings for the roulette. Empty, every job's default, keeps
 * none.
 *
 * @param {Object} props
 * @param {{price?: number, size?: number, areaKm?: number}|null} props.value
 * @param {(next: Object|null) => void} props.onChange Called with `null` when nothing is left.
 * @returns {React.ReactElement}
 */
export default function ExploreMarginSettings({ value, onChange }) {
  const t = useTranslation();
  return (
    <div className="pagingSettings">
      {ROWS.map(({ key, max, step, unit, scale }) => {
        const label = t(`jobs.mutation.exploreMargin.${key}`);
        return (
          <div className="pagingSettings__row" key={key}>
            <div className="pagingSettings__target">
              <span className="pagingSettings__label">{label}</span>
              <span className="pagingSettings__hint">{t(`jobs.mutation.exploreMargin.${key}Hint`)}</span>
            </div>
            <InputNumber
              className="pagingSettings__number"
              min={0}
              max={max}
              step={step}
              aria-label={label}
              placeholder="0"
              suffix={<span className="pagingSettings__unit">{unit}</span>}
              value={value?.[key] == null ? '' : Math.round(value[key] * scale * 10) / 10}
              onChange={(typed) => onChange(withMarginChange(value, key, Number(typed) / scale))}
            />
          </div>
        );
      })}
    </div>
  );
}

ExploreMarginSettings.displayName = 'ExploreMarginSettings';
