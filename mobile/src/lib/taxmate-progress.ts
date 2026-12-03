/**
 * The steps shown while TaxMate answers. The app makes one request and the
 * server replies in one piece, so these steps are timed, not reported live:
 * the first step shows at once, the second after a short wait.
 */
export const TAXMATE_STEP_DELAY_MS = 1500;

export type TaxMateStep = 'reading' | 'working';

export function taxMateStepAt(elapsedMs: number): TaxMateStep {
  return elapsedMs < TAXMATE_STEP_DELAY_MS ? 'reading' : 'working';
}
