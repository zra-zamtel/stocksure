import type { TaxMateReply } from './api';

const PREVIEW_TOPICS = [
  { id: 1, question: 'How should I review my sales?' },
  { id: 2, question: 'What should I track for tax planning?' },
];

/** Local scripted replies for testing the chat interface without Django or the AI service. */
export function taxMatePreviewReply(question: string): TaxMateReply {
  const prompt = question.trim().toLowerCase();
  let answer: string;

  if (/^(hi|hello|hey|good morning|good afternoon)\b/.test(prompt)) {
    answer = 'Hi! I’m here. Ask me about sales, stock, or getting ready for tax time.';
  } else if (/sales|turnover|revenue|sold/.test(prompt)) {
    answer = 'I can help you review sales, but this preview is not connected to your shop records. Once the backend is connected, I can explain the synced totals and what they include.';
  } else if (/stock|inventory|reorder|product/.test(prompt)) {
    answer = 'I can help you think through stock levels. In this preview I cannot see your product list or quantities; those figures will be available when the app reconnects to its data.';
  } else if (/tax|zra|tpin|file|payment/.test(prompt)) {
    answer = 'For planning, keep clear records of sales, expenses, and payments, then check the current requirements with ZRA. This preview does not read your shop records or provide an official tax assessment.';
  } else {
    answer = 'I’ve received your question. This local preview lets you try the chat; it is not connected to live AI or shop records yet. Try asking about sales, stock, or tax planning.';
  }

  return {
    answered: true,
    answer,
    generated: false,
    disclaimer: 'Preview guidance only; this is not an official ZRA assessment.',
    official_channel: 'Confirm tax decisions with ZRA through its official channels.',
    data_notice: 'Preview mode runs on this device. It does not contact the backend, the AI service, or your shop records.',
    suggested_topics: PREVIEW_TOPICS,
  };
}
