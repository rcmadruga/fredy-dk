/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { useMemo, useState } from 'react';
import { Radar } from 'react-chartjs-2';
import { IconChevronLeft, IconChevronRight } from '@douyinfe/semi-icons';

import { registerScoreChart } from '../../components/cards/chartTheme.js';
import ListingPhoto from '../../components/listings/ListingPhoto.jsx';
import { buildRadar } from '../../components/listings/scoreRadar.js';
import { useCurrencyOf } from '../../hooks/useCurrencyOf.js';
import { useLocale, useTranslation } from '../../services/i18n/i18n.jsx';
import { galleryPictures } from '../../services/listings/listingPictures.js';
import { formatDecimal } from '../../services/number/numberService.js';
import { formatListingPrice } from '../../services/price/priceService.js';
import { biggestDifference, describeOutside } from '../../services/roulette/rouletteText.js';
import { radarSpokes } from '../../services/score/scoreDisplay.js';

registerScoreChart();

/**
 * The pictures of a card: one at a time, with the price and the address on it.
 *
 * @param {{card: Object}} props
 * @returns {React.ReactElement}
 */
export function CardPhotos({ card }) {
  const t = useTranslation();
  const locale = useLocale();
  const currencyOf = useCurrencyOf();
  const pictures = useMemo(() => galleryPictures({ ...card, image_url: card.imageUrl }), [card]);
  const [index, setIndex] = useState(0);
  const step = (by) => setIndex((index + by + pictures.length) % pictures.length);

  return (
    <div className="rouletteCard__photos">
      <ListingPhoto
        key={pictures[index]?.src ?? 'none'}
        src={pictures[index]?.src ?? null}
        className="rouletteCard__photo"
      />
      <div className="rouletteCard__shade" />
      <div className="rouletteCard__pills">
        {card.outside != null && (
          <span className="rouletteCard__pill rouletteCard__pill--outside">
            {t('roulette.outside.label')} · {describeOutside(card.outside, { t, locale })}
          </span>
        )}
        {pictures.length > 1 && (
          <span className="rouletteCard__pill rouletteCard__pill--count">
            {t('listing.detail.pictureCount', { current: index + 1, total: pictures.length })}
          </span>
        )}
      </div>
      {pictures.length > 1 && (
        <>
          <button
            type="button"
            className="rouletteCard__step rouletteCard__step--previous"
            aria-label={t('roulette.previousPhoto')}
            onClick={() => step(-1)}
          >
            <IconChevronLeft />
          </button>
          <button
            type="button"
            className="rouletteCard__step rouletteCard__step--next"
            aria-label={t('roulette.nextPhoto')}
            onClick={() => step(1)}
          >
            <IconChevronRight />
          </button>
        </>
      )}
      <div className="rouletteCard__caption">
        {card.price != null && (
          <div className="rouletteCard__price">{formatListingPrice(card.price, locale, currencyOf(card))}</div>
        )}
        <div>{[card.address, card.jobName].filter(Boolean).join(' · ')}</div>
      </div>
    </div>
  );
}

/**
 * The figures of a listing in a row.
 *
 * @param {{listing: Object}} props
 * @returns {React.ReactElement}
 */
export function Facts({ listing }) {
  const t = useTranslation();
  const locale = useLocale();
  const currencyOf = useCurrencyOf();
  const facts = [
    listing.size != null && `${formatDecimal(listing.size, locale)} m²`,
    listing.rooms != null && t('roulette.rooms', { count: formatDecimal(listing.rooms, locale) }),
    listing.pricePerSqm != null &&
      `${formatListingPrice(Math.round(listing.pricePerSqm), locale, currencyOf(listing))}/m²`,
    listing.energyClass && t('roulette.energy', { label: listing.energyClass }),
    listing.buildYear != null && t('roulette.built', { year: listing.buildYear }),
  ].filter(Boolean);
  if (facts.length === 0) return null;
  return (
    <ul className="rouletteFacts">
      {facts.map((fact) => (
        <li key={fact}>{fact}</li>
      ))}
    </ul>
  );
}

const rounded = (score) => (score == null ? '–' : Math.round(score));

/**
 * The household's score, with everybody's own drawn over each other.
 *
 * @param {{card: Object}} props
 * @returns {React.ReactElement|null} Nothing for a listing without a score.
 */
export function HouseholdScore({ card }) {
  const t = useTranslation();
  const others = card.members.filter((member) => !member.isMe && member.score != null);
  const radar = useMemo(
    () =>
      card.score == null
        ? null
        : buildRadar(
            radarSpokes(card.score, t),
            t,
            others.map((member) => ({ name: member.name, spokes: radarSpokes(member.score, t) })),
          ),
    [card, t],
  );
  if (radar == null) return null;
  const difference = biggestDifference(card.members);

  return (
    <div className="rouletteScore">
      <div
        className="rouletteScore__chart"
        role="img"
        aria-label={card.score.groups
          .map((group) => `${t(`score.group.${group.id}`)} ${group.off ? t('score.groupOff') : rounded(group.score)}`)
          .join(', ')}
      >
        <Radar data={radar.data} options={radar.options} />
      </div>
      <div>
        <div className="rouletteScore__label">
          {t(others.length > 0 ? 'roulette.householdScore' : 'roulette.yourScore')}
        </div>
        <div className="rouletteScore__total">
          {rounded(card.householdScore)} <small>/ 100</small>
        </div>
        {others.length > 0 && (
          <ul className="rouletteScore__people">
            <li className="scorePerson scorePerson--me">
              {t('roulette.you')} · {rounded(card.score.total)}
            </li>
            {others.map((member, i) => (
              <li key={member.userId} className={`scorePerson scorePerson--${(i % 3) + 1}`}>
                {member.name} · {rounded(member.score.total)}
              </li>
            ))}
          </ul>
        )}
        {difference != null && (
          <div className="rouletteScore__difference">
            {t('roulette.differMost', {
              name: difference.name,
              group: t(`score.group.${difference.group}`),
              mine: difference.mine,
              theirs: difference.theirs,
            })}
          </div>
        )}
      </div>
    </div>
  );
}
