/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { useCallback, useEffect, useState } from 'react';
import { Button, Spin, Toast } from '@douyinfe/semi-ui-19';
import { Link } from 'react-router';

import Headline from '../../components/headline/Headline.jsx';
import { IconDisagreements } from '../../components/icons/StrokeIcons.jsx';
import ListingPhoto from '../../components/listings/ListingPhoto.jsx';
import SettingsEmptyState from '../../components/settingsShell/SettingsEmptyState.jsx';
import { useCurrencyOf } from '../../hooks/useCurrencyOf.js';
import { useLocale, useTranslation } from '../../services/i18n/i18n.jsx';
import { listingPictureSrc } from '../../services/listings/listingPictures.js';
import { formatListingPrice } from '../../services/price/priceService.js';
import { reasonLabel } from '../../services/roulette/rouletteText.js';
import { useActions } from '../../services/state/store.js';
import { errorMessage, xhrGet, xhrPost } from '../../services/xhr.js';
import { Facts } from './cardParts.jsx';
import './roulette.less';

/**
 * The listings the household does not agree on, with what each person said. Changing one's own answer
 * settles it.
 *
 * @returns {React.ReactElement}
 */
export default function Disagreements() {
  const t = useTranslation();
  const locale = useLocale();
  const currencyOf = useCurrencyOf();
  const actions = useActions();
  const [listings, setListings] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setListings((await xhrGet('/api/roulette/disagreements')).json);
    } catch (error) {
      setListings([]);
      Toast.error(errorMessage(error, t('roulette.loadError')));
    }
  }, [t]);

  useEffect(() => {
    load();
  }, []);

  const changeMind = async (listing, mine) => {
    setBusy(true);
    try {
      // The reasons were given for the old answer, so they do not come along.
      await xhrPost('/api/roulette/ratings', {
        listingId: listing.id,
        verdict: mine.verdict === 'explore' ? 'pass' : 'explore',
      });
      await load();
      actions.roulette.getCounts();
    } catch (error) {
      Toast.error(errorMessage(error, t('roulette.saveError')));
    }
    setBusy(false);
  };

  let content;
  if (listings == null) {
    content = <Spin size="large" className="roulette__loading" />;
  } else if (listings.length === 0) {
    content = (
      <SettingsEmptyState
        icon={<IconDisagreements />}
        title={t('roulette.noDisagreements')}
        description={t('roulette.noDisagreementsText')}
      />
    );
  } else {
    content = (
      <ul className="suggestions">
        {listings.map((listing) => {
          const mine = listing.ratings.find((rating) => rating.isMe);
          return (
            <li key={listing.id} className="disagreement">
              <ListingPhoto
                src={listingPictureSrc({ id: listing.id, image_url: listing.imageUrl })}
                className="disagreement__photo"
              />
              <div className="disagreement__body">
                <h2 className="suggestion__title">
                  <Link to={`/listings/listing/${listing.id}`}>{listing.title}</Link>
                </h2>
                <p className="suggestion__text">
                  {[
                    listing.price != null && formatListingPrice(listing.price, locale, currencyOf(listing)),
                    listing.address,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                <Facts listing={listing} />
                <ul className="disagreement__ratings">
                  {listing.ratings.map((rating) => (
                    <li key={rating.userId}>
                      <strong>{rating.isMe ? t('roulette.you') : rating.name}</strong>
                      <span className={`disagreement__verdict disagreement__verdict--${rating.verdict}`}>
                        {t(`roulette.${rating.verdict}`)}
                      </span>
                      {rating.total != null && <span>{t('roulette.scored', { score: Math.round(rating.total) })}</span>}
                      {rating.reasons.length > 0 && (
                        <span>{rating.reasons.map((reason) => reasonLabel(reason, t)).join(', ')}</span>
                      )}
                      {rating.note && <q>{rating.note}</q>}
                    </li>
                  ))}
                </ul>
                {listing.opposite && mine != null && (
                  <Button size="small" disabled={busy} onClick={() => changeMind(listing, mine)}>
                    {t(mine.verdict === 'explore' ? 'roulette.changeToPass' : 'roulette.changeToExplore')}
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div className="roulette">
      <Headline text={t('nav.disagreements')} subtitle={t('roulette.disagreementsText')} />
      {content}
    </div>
  );
}

Disagreements.displayName = 'Disagreements';
