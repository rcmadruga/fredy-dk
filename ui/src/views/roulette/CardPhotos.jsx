/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { useMemo, useState } from 'react';
import { IconChevronLeft, IconChevronRight } from '@douyinfe/semi-icons';

import ListingPhoto from '../../components/listings/ListingPhoto.jsx';
import { useCurrencyOf } from '../../hooks/useCurrencyOf.js';
import { useLocale, useTranslation } from '../../services/i18n/i18n.jsx';
import { galleryPictures } from '../../services/listings/listingPictures.js';
import { formatListingPrice } from '../../services/price/priceService.js';

/**
 * The pictures of a card: one at a time, with the price and the address on it.
 *
 * @param {{card: Object}} props
 * @returns {React.ReactElement}
 */
export default function CardPhotos({ card }) {
  const t = useTranslation();
  const locale = useLocale();
  const currencyOf = useCurrencyOf();
  const pictures = useMemo(() => galleryPictures(card), [card]);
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
      {pictures.length > 1 && (
        <>
          <div className="rouletteCard__pills">
            <span className="rouletteCard__pill rouletteCard__pill--count">
              {t('listing.detail.pictureCount', { current: index + 1, total: pictures.length })}
            </span>
          </div>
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
        <div>{[card.address, card.job_name].filter(Boolean).join(' · ')}</div>
      </div>
    </div>
  );
}
