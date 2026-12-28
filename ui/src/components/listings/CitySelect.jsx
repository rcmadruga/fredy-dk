/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { Select } from '@douyinfe/semi-ui-19';

import { useTranslation } from '../../services/i18n/i18n.jsx';

/**
 * The listings split by city: every city of the current selection with its count, one click to
 * narrow to it. Outside the filter drawer, because it is the first cut people make.
 *
 * @param {Object} props
 * @param {string|null} props.value The picked city.
 * @param {Array<{name: string, count: number}>} [props.cities]
 * @param {(patch: Object) => void} props.onChange Applies a URL patch.
 * @param {'small'|'default'|'large'} [props.size]
 */
export default function CitySelect({ value, cities = [], onChange, size = 'default' }) {
  const t = useTranslation();
  // A picked city the other filters have emptied stays listed, so the control still names it.
  const options =
    value != null && !cities.some((city) => city.name === value) ? [{ name: value, count: 0 }, ...cities] : cities;

  return (
    <Select
      aria-label={t('listings.filterCity')}
      prefix={t('listings.filterCity')}
      placeholder={t('listings.filterCityAll')}
      size={size}
      filter
      showClear
      value={value ?? undefined}
      onChange={(city) => onChange({ city: city ?? null, page: 1 })}
      style={{ minWidth: 200 }}
      optionList={options.map(({ name, count }) => ({ value: name, label: `${name} (${count})` }))}
    />
  );
}
