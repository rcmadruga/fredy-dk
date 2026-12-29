/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { useTranslation } from '../../services/i18n/i18n.jsx';
import { bandOf } from '../../services/score/scoreDisplay.js';

import './ListingScoreChip.less';

/**
 * The "fits you" number in the overview, beside the score and marked with a heart so the two are
 * not mistaken for each other. Renders nothing until enough listings have been rated.
 *
 * @param {Object} props
 * @param {{score: (number|null)}|null} [props.fit]
 */
export default function ListingFitChip({ fit }) {
  const t = useTranslation();
  if (fit?.score == null) return null;
  return (
    <span
      className={`listingScoreChip listingScoreChip--${bandOf(fit.score)}`}
      title={t('fit.title')}
      aria-label={`${t('fit.title')}: ${fit.score}`}
    >
      ♥ {fit.score}
    </span>
  );
}
