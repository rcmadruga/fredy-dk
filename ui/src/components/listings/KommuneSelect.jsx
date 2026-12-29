/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { Select } from '@douyinfe/semi-ui-19';

import { useTranslation } from '../../services/i18n/i18n.jsx';

/**
 * The listings split by kommune: every kommune of the current selection with its count, one click to
 * narrow to it, more to widen it again. Outside the filter drawer, because it is the first cut people make.
 *
 * @param {Object} props
 * @param {string[]|null} props.value The picked kommunes.
 * @param {Array<{name: string, count: number}>} [props.kommunes]
 * @param {(patch: Object) => void} props.onChange Applies a URL patch.
 * @param {'small'|'default'|'large'} [props.size]
 */
export default function KommuneSelect({ value, kommunes = [], onChange, size = 'default' }) {
  const t = useTranslation();
  const picked = value ?? [];
  // A picked kommune the other filters have emptied stays listed, so the control still names it.
  const emptied = picked.filter((name) => !kommunes.some((kommune) => kommune.name === name));
  const options = [...emptied.map((name) => ({ name, count: 0 })), ...kommunes];

  return (
    <Select
      aria-label={t('listings.filterKommune')}
      prefix={t('listings.filterKommune')}
      placeholder={t('listings.filterKommuneAll')}
      size={size}
      filter
      multiple
      maxTagCount={2}
      showClear
      value={picked}
      onChange={(next) => onChange({ kommune: next?.length > 0 ? next : null, page: 1 })}
      style={{ minWidth: 200 }}
      optionList={options.map(({ name, count }) => ({ value: name, label: `${name} (${count})` }))}
    />
  );
}
