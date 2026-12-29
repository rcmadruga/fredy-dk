/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { useEffect, useState } from 'react';

import { xhrGet } from '../../../services/xhr.js';
import { format } from '../../../services/time/timeService.js';
import { formatListingPrice } from '../../../services/price/priceService.js';
import { useCurrencyOf } from '../../../hooks/useCurrencyOf.js';
import { useTranslation, useLocale } from '../../../services/i18n/i18n.jsx';
import './ListingHistoryCard.less';

/**
 * What happened to this listing since Fredy found it, newest first, and when it was last checked.
 *
 * @param {Object} props
 * @param {Object} props.listing
 * @returns {React.ReactElement}
 */
export default function ListingHistoryCard({ listing }) {
  const t = useTranslation();
  const locale = useLocale();
  const currency = useCurrencyOf()(listing);
  const [entries, setEntries] = useState([]);

  // Keyed on what an entry comes from, so a check or a reactivation on this page shows up at once.
  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const { json } = await xhrGet(`/api/listings/${listing.id}/history`);
        if (!cancelled) setEntries(Array.isArray(json) ? json : []);
      } catch {
        if (!cancelled) setEntries([]);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [listing.id, listing.is_active, listing.price, listing.last_checked_at]);

  return (
    <section className="listing-card listing-history">
      <h2 className="listing-card__label">{t('listing.history.title')}</h2>

      <ol className="listing-history__list">
        {entries.map((entry) => (
          <li
            key={`${entry.type}-${entry.at}`}
            className={`listing-history__entry listing-history__entry--${entry.type}`}
          >
            <span className="listing-history__event">
              {t(`listing.history.${entry.type}`)}
              {entry.oldPrice != null && entry.newPrice != null && entry.oldPrice !== entry.newPrice && (
                <span className="listing-history__price">
                  {formatListingPrice(entry.oldPrice, locale, currency)} →{' '}
                  {formatListingPrice(entry.newPrice, locale, currency)}
                </span>
              )}
            </span>
            <time className="listing-history__date" dateTime={new Date(entry.at).toISOString()}>
              {format(entry.at, false, locale)}
            </time>
          </li>
        ))}
      </ol>

      <p className="listing-history__checked">
        {listing.last_checked_at
          ? t('listing.history.lastChecked', { date: format(Number(listing.last_checked_at), false, locale) })
          : t('listing.history.neverChecked')}
      </p>
    </section>
  );
}

ListingHistoryCard.displayName = 'ListingHistoryCard';
