import { describe, expect, it } from 'vitest';
import { requestedTaxMateStats } from './taxmate-stats';

describe('TaxMate facts shown in chat', () => {
  it('keeps general conversation and tax guidance free of stats', () => {
    expect(requestedTaxMateStats('Hello, how can I prepare for tax time?')).toEqual([]);
    expect(requestedTaxMateStats('What does verified sales mean?')).toEqual([]);
  });

  it('shows only the requested business metric sections', () => {
    expect(requestedTaxMateStats('Check my stock levels')).toEqual(['stock']);
    expect(requestedTaxMateStats('How much were my sales this month?')).toEqual(['sales']);
    expect(requestedTaxMateStats('Was tax paid in March?')).toEqual(['tax_paid']);
    expect(requestedTaxMateStats('How much tax is due?')).toEqual(['tax_estimate']);
    expect(requestedTaxMateStats('Compare counted cash with sales today')).toEqual(['sales', 'cash']);
    expect(requestedTaxMateStats('Which mobile money network received payments?')).toEqual(['payments']);
  });
});
