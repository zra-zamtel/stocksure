import type { Ngwee, TaxRules } from './types';

/**
 * Where a shop stands with ZRA, worked out from what StockSure already knows,
 * so Pay ZRA can send the owner the right way without asking them to choose.
 *
 * - `register`: no TPIN on record. ZRA takes nothing without one; the owner
 *   either types the TPIN they have or follows the PACRA guide to get one
 *   (registering a business name with PACRA also gets a TPIN from ZRA).
 * - `income_tax`: sales this year reached the turnover tax ceiling (K5 million),
 *   so turnover tax no longer applies and there is no fixed amount to pay here.
 * - `turnover_tax`: registered and under the ceiling; pay the TaxPot.
 *
 * `checkVat` is a prompt to ask ZRA, not a ruling: the rule for shops between
 * the VAT threshold and the turnover tax ceiling is not settled in our sources.
 */
/** ZRA's TaxOnline portal, where registration and income tax returns happen. */
export const ZRA_TAX_ONLINE_URL = 'https://portal.zra.org.zm';

export type TaxStandingKind = 'register' | 'turnover_tax' | 'income_tax';

export interface TaxStanding {
  kind: TaxStandingKind;
  /** The tax this shop's sales fall under, whether or not it is registered yet. */
  category: 'turnover_tax' | 'income_tax';
  checkVat: boolean;
}

/** A TPIN is ten digits; anything else is treated as not given. */
export function hasTpin(tpin: string | null | undefined): boolean {
  return (tpin ?? '').replace(/\D/g, '').length === 10;
}

export function taxStanding(input: {
  tpin: string | null | undefined;
  /** Sales so far this calendar year, the basis of both thresholds. */
  yearToDate: Ngwee;
  rules: TaxRules;
}): TaxStanding {
  const category = input.yearToDate >= input.rules.threshold ? 'income_tax' : 'turnover_tax';
  const checkVat =
    input.rules.vatThreshold !== undefined && input.yearToDate >= input.rules.vatThreshold;
  const kind = !hasTpin(input.tpin) ? 'register' : category;
  return { kind, category, checkVat };
}
