import { describe, expect, it } from 'vitest';
import { hasTpin, taxStanding } from './tax-standing';
import type { TaxRules } from './types';

const rules: TaxRules = {
  version: 2,
  rate: 0.05,
  threshold: 500_000_000,
  thresholdBasis: 'year',
  periodDays: 30,
  dueDaysAfterPeriod: 14,
  reminderDaysBefore: [7, 3, 0],
  vatThreshold: 80_000_000,
};

describe('taxStanding', () => {
  it('pays turnover tax when registered and under K5 million', () => {
    expect(taxStanding({ tpin: '1002003004', yearToDate: 1_000_000, rules })).toEqual({
      kind: 'turnover_tax',
      category: 'turnover_tax',
      checkVat: false,
    });
  });

  it('sends a shop with no TPIN to register first, whatever its sales', () => {
    expect(taxStanding({ tpin: '', yearToDate: 1_000_000, rules }).kind).toBe('register');
    expect(taxStanding({ tpin: null, yearToDate: 600_000_000, rules })).toMatchObject({
      kind: 'register',
      category: 'income_tax',
    });
  });

  it('moves to income tax at exactly K5 million this year', () => {
    expect(taxStanding({ tpin: '1002003004', yearToDate: 499_999_999, rules }).kind).toBe('turnover_tax');
    expect(taxStanding({ tpin: '1002003004', yearToDate: 500_000_000, rules }).kind).toBe('income_tax');
  });

  it('suggests checking VAT from K800,000 a year', () => {
    expect(taxStanding({ tpin: '1002003004', yearToDate: 79_999_999, rules }).checkVat).toBe(false);
    expect(taxStanding({ tpin: '1002003004', yearToDate: 80_000_000, rules }).checkVat).toBe(true);
  });

  it('never suggests VAT when the rules have no VAT threshold', () => {
    const { vatThreshold: _vat, ...noVat } = rules;
    expect(taxStanding({ tpin: '1002003004', yearToDate: 900_000_000, rules: noVat }).checkVat).toBe(false);
  });
});

describe('hasTpin', () => {
  it('takes ten digits, spaced or not', () => {
    expect(hasTpin('100-200-3004')).toBe(true);
    expect(hasTpin('12345')).toBe(false);
    expect(hasTpin(undefined)).toBe(false);
  });
});
