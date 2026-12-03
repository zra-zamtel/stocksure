import { describe, expect, it } from 'vitest';
import { taxMatePreviewReply } from './taxmate-preview';

describe('TaxMate frontend preview', () => {
  it('replies locally to common topics without claiming to read shop data', () => {
    const reply = taxMatePreviewReply('How are my sales looking?');

    expect(reply.answer).toContain('not connected to your shop records');
    expect(reply.generated).toBe(false);
    expect(reply.data_notice).toContain('does not contact the backend');
  });

  it('returns friendly local responses for greetings and unknown topics', () => {
    expect(taxMatePreviewReply('Hello').answer).toContain('Ask me about sales');
    expect(taxMatePreviewReply('Can you help me?').answer).toContain('local preview');
  });
});
