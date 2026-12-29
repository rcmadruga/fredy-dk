/*
 * Copyright (c) 2026 by Christian Kellner.
 * Licensed under Apache-2.0 with Commons Clause and Attribution/Naming Clause
 */

import { activePersons, computeBudget, debtFreeAges, netIncomeOf, recommendRate } from '../affordability.js';
import { num } from '../constants.js';
import { normalizeProfile } from '../profile.js';
import { DK_CURRENCY } from './constants.js';
import { calculateDanishFinancing } from './financing.js';
import { bankLimits, judgeByBankRules, maxBankPrice } from './bankRules.js';

/**
 * Whether the profile is a Danish purchase profile: the buying tab was switched to Denmark.
 *
 * @param {Object|null|undefined} profile
 * @returns {boolean}
 */
export function isDanishMarket(profile) {
  const market = profile?.financing?.market;
  // A household that only saved renting has no financing block, so its country answers.
  return market === 'dk' || (market == null && profile?.rulesCountry === 'dk');
}

/**
 * Whether there is enough to judge a Danish purchase: income, living costs, a saved buying block,
 * and the two things a bank cannot do without, yearly income before tax and the cash on hand.
 *
 * @param {Object|null|undefined} profile The raw stored profile.
 * @returns {boolean}
 */
export function isDanishProfileComplete(profile) {
  if (profile == null || typeof profile !== 'object') {
    return false;
  }
  if (netIncomeOf(profile) <= 0) {
    return false;
  }
  if (profile.livingCosts == null || !Number.isFinite(Number(profile.livingCosts))) {
    return false;
  }
  const financing = profile.financing;
  if (financing == null || typeof financing !== 'object') {
    return false;
  }
  return financing.equity != null && num(financing.dk?.grossIncomeYearly, 0) > 0;
}

/**
 * The inputs of the Danish model for a profile and, optionally, one advert.
 *
 * The user's choices (rates, terms, fees, cash on hand) come from the profile. Facts about the home
 * come from the advert when there is one, and win over anything typed into the calculator page,
 * because the page's fields are only there for a home that has no advert.
 *
 * @param {import('../../../types/finance.js').FinanceProfile} profile A normalized profile.
 * @param {Object} [context]
 * @param {import('../../sale/saleTerms.js').SaleTerms|null} [context.saleTerms] The advert's sale terms.
 * @returns {Object}
 */
export function danishParamsFor(profile, { saleTerms = null } = {}) {
  const own = profile.financing?.dk ?? {};
  const advert = (value, fallback) => (value != null ? value : fallback);
  return {
    ...own,
    purchasePrice: profile.financing?.purchasePrice,
    cashAvailable: profile.financing?.equity,
    publicValuation: advert(saleTerms?.publicValuation, own.publicValuation),
    ownerCostMonthly: advert(saleTerms?.ownerCostMonthly, own.ownerCostMonthly),
    landTaxPerMille: advert(saleTerms?.landTaxPerMille, own.landTaxPerMille),
    persons: Math.max(1, activePersons(profile).length),
  };
}

/**
 * Everything the UI, the listing card and the MCP tool need for a Danish purchase.
 *
 * Judged as a bank judges it (see `bankRules.js`): the monthly housing cost is the loans after
 * rentefradrag plus the ejerudgift. Without a known ejerudgift the tests are run on the loans alone,
 * which `dk.totalMonthly.ownerCostKnown` says.
 *
 * @param {import('../../../types/finance.js').FinanceProfile} rawProfile
 * @param {Object} [context]
 * @param {import('../../sale/saleTerms.js').SaleTerms|null} [context.saleTerms]
 * @returns {Object}
 */
export function computeDanishResult(rawProfile, context = {}) {
  const profile = normalizeProfile(rawProfile);
  const budget = computeBudget(profile);
  const params = danishParamsFor(profile, context);
  // An unanswered cash field is not the same as none: the profile's defaults would make it zero.
  if (rawProfile?.financing?.equity == null) {
    params.cashAvailable = null;
  }
  const dk = calculateDanishFinancing(params);

  const limits = bankLimits(profile.financing?.dk, params.persons);
  const bank = judgeByBankRules(dk, budget, limits, profile.existingDebt);
  const recommendation = recommendRate(budget, {});

  return {
    model: 'dk',
    currency: DK_CURRENCY,
    profile,
    budget,
    dk,
    bank: { ...bank, limits, maxMonthlyHousing: Math.max(0, budget.disposable - limits.minDisposable) },
    recommendation: {
      ...recommendation,
      maxAffordablePrice: maxBankPrice(params, budget, limits, profile.existingDebt),
    },
    verdict: bank.verdict,
    rateShareOfNetIncome:
      budget.netIncome > 0 ? (dk.totalMonthly.net + budget.existingDebtRate) / budget.netIncome : null,
    debtFreeAges: debtFreeAges(profile, dk.payoffMonths),
  };
}

/**
 * Reject Danish inputs that would produce a meaningless answer. Nothing to check when the profile
 * has no Danish block, which is every profile that never opened the Danish buying tab.
 *
 * @param {Object|null|undefined} dk The profile's `financing.dk`.
 * @returns {string|null} An error message, or null when the input is usable.
 */
export function validateDanishParams(dk) {
  if (dk == null || typeof dk !== 'object') {
    return null;
  }
  const rates = [dk.realkredit?.rate, dk.bank?.rate, dk.downPaymentPct, dk.realkredit?.pct, dk.deductionPct];
  if (rates.some((rate) => rate != null && rate !== '' && (num(rate) < 0 || num(rate) > 100))) {
    return 'Danish rates and percentages must be between 0 and 100.';
  }
  const money = [
    dk.grossIncomeYearly,
    dk.children,
    dk.maxDebtFactor,
    dk.stretchDebtFactor,
    dk.minDisposable,
    dk.lenderFees,
    dk.advisorFee,
    dk.ownerChangeInsurance,
    dk.ownerCostMonthly,
    dk.publicValuation,
  ];
  if (money.some((value) => value != null && value !== '' && num(value) < 0)) {
    return 'Danish amounts must not be negative.';
  }
  return null;
}
