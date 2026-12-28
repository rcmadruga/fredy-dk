/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { Button } from '@douyinfe/semi-ui-19';
import { IconDislikeThumb, IconLikeThumb } from '@douyinfe/semi-icons';

import { useTranslation } from '../../../services/i18n/i18n.jsx';
import { bandOf } from '../../../services/score/scoreDisplay.js';
import './ListingFitCard.less';

export const REASONS = ['price', 'location', 'size', 'condition'];

/**
 * The thumbs on a listing and, once enough listings have been rated, how well this one fits what
 * was liked before. Separate from the score: the score measures against the targets the job sets,
 * this learns from what the household actually did.
 *
 * @param {Object} props
 * @param {Object} props.listing A row from the detail endpoint, with `fit`.
 * @param {(thumb: 1|-1|null, reasons: string[]) => void} props.onRate
 */
export default function ListingFitCard({ listing, onRate }) {
  const t = useTranslation();
  const fit = listing?.fit;
  if (!fit) return null;

  const reasons = fit.reasons ?? [];
  const toggleReason = (reason) =>
    onRate(fit.thumb, reasons.includes(reason) ? reasons.filter((r) => r !== reason) : [...reasons, reason]);
  const factorLabel = (key) => (key.startsWith('kommune:') ? t('fit.kommune') : t(`score.metric.${key}`));

  return (
    <section className="listing-card listing-fit">
      <h2 className="listing-card__label">{t('fit.title')}</h2>

      {fit.score == null ? (
        <p className="listing-fit__progress">{t('fit.progress', { liked: fit.liked, disliked: fit.disliked })}</p>
      ) : (
        <>
          <p className={`listing-fit__score listing-fit__score--${bandOf(fit.score)}`}>
            {fit.score} <span>{t('score.outOf')}</span>
          </p>
          <ul className="listing-fit__factors">
            {fit.factors.map((factor) => (
              <li key={factor.key}>
                <span aria-label={t(factor.up ? 'fit.up' : 'fit.down')}>{factor.up ? '↑' : '↓'}</span>{' '}
                {factorLabel(factor.key)}
              </li>
            ))}
          </ul>
        </>
      )}

      {listing.fitOthers?.length > 0 && (
        <ul className="listing-fit__others">
          {listing.fitOthers.map((other) => (
            <li key={other.name}>
              <span>{other.name}</span>
              {other.thumb != null && (
                <span role="img" aria-label={t(other.thumb === 1 ? 'fit.like' : 'fit.dislike')}>
                  {other.thumb === 1 ? <IconLikeThumb /> : <IconDislikeThumb />}
                </span>
              )}
              {other.score != null && (
                <span className={`listing-fit__other--${bandOf(other.score)}`}>♥ {other.score}</span>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="listing-fit__row">
        {[1, -1].map((thumb) => (
          <Button
            key={thumb}
            icon={thumb === 1 ? <IconLikeThumb /> : <IconDislikeThumb />}
            theme={fit.thumb === thumb ? 'solid' : 'light'}
            aria-pressed={fit.thumb === thumb}
            onClick={() => onRate(fit.thumb === thumb ? null : thumb, [])}
          >
            {t(thumb === 1 ? 'fit.like' : 'fit.dislike')}
          </Button>
        ))}
      </div>

      {fit.thumb != null && (
        <div className="listing-fit__row" role="group" aria-label={t('fit.why')}>
          <span className="listing-fit__why">{t('fit.why')}</span>
          {REASONS.map((reason) => (
            <Button
              key={reason}
              size="small"
              theme={reasons.includes(reason) ? 'solid' : 'borderless'}
              aria-pressed={reasons.includes(reason)}
              onClick={() => toggleReason(reason)}
            >
              {t(`fit.reason.${reason}`)}
            </Button>
          ))}
        </div>
      )}
    </section>
  );
}
