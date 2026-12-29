/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { VERDICT_COLORS } from '../../../components/cards/chartTheme.js';
import { formatListingPrice } from '../../../services/price/priceService.js';
import { formatDecimal } from '../../../services/number/numberService.js';
import { useLocale, useTranslation } from '../../../services/i18n/i18n.jsx';

/**
 * A home's verdict and the three bank tests behind it, as the server ran them (`result.bank`).
 *
 * @param {Object} props
 * @param {Object} props.result The Danish result (`model: 'dk'`).
 * @param {boolean} [props.compact] Tighter layout for the listing detail card.
 * @returns {React.ReactElement}
 */
export default function DanishVerdict({ result, compact = false }) {
  const t = useTranslation();
  const locale = useLocale();
  const { verdict, bank } = result;
  const { debtFactor, disposable, cash } = bank;
  const kr = (value) => formatListingPrice(Math.round(Number(value)), locale, 'DKK');

  const checks = [
    debtFactor.value != null && {
      id: 'debtFactor',
      state: debtFactor.result,
      text: t('finance.dk.checkDebtFactor', {
        value: formatDecimal(Math.round(debtFactor.value * 10) / 10, locale),
        max: formatDecimal(debtFactor.max, locale),
      }),
    },
    {
      id: 'disposable',
      state: disposable.result,
      text: t('finance.dk.checkDisposable', { value: kr(disposable.value), min: kr(disposable.min) }),
    },
    cash.shortfall != null && {
      id: 'cash',
      state: cash.result,
      text:
        cash.shortfall > 0
          ? t('finance.dk.cashShortfall', { amount: kr(cash.shortfall) })
          : t('finance.dk.checkCash', { amount: kr(cash.needed) }),
    },
  ].filter(Boolean);

  return (
    <div className={`verdictBanner${compact ? ' verdictBanner--compact' : ''}`} role="status">
      <span className="verdictBanner__headline">
        {verdict == null ? (
          t('finance.dk.verdictNeeds')
        ) : (
          <span className="verdictBanner__word" style={{ color: VERDICT_COLORS[verdict] }}>
            {t(`finance.verdict.${verdict}`)}
          </span>
        )}
      </span>
      {checks.map(({ id, state, text }) => (
        <span className="verdictBanner__advice" key={id}>
          <span style={{ color: VERDICT_COLORS[state] }}>{state === 'affordable' ? '✓' : '✗'}</span> {text}
        </span>
      ))}
    </div>
  );
}

DanishVerdict.displayName = 'DanishVerdict';
