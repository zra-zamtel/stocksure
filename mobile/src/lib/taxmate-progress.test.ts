import { describe, expect, it } from 'vitest';
import { TAXMATE_STEP_DELAY_MS, taxMateStepAt } from './taxmate-progress';

describe('taxMateStepAt', () => {
  it('starts by reading the question', () => {
    expect(taxMateStepAt(0)).toBe('reading');
  });

  it('moves on to checking records after the delay', () => {
    expect(taxMateStepAt(TAXMATE_STEP_DELAY_MS - 1)).toBe('reading');
    expect(taxMateStepAt(TAXMATE_STEP_DELAY_MS)).toBe('working');
    expect(taxMateStepAt(8000)).toBe('working');
  });
});
