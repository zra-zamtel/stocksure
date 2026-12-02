export type TaxMateStatSection = 'sales' | 'stock' | 'cash' | 'payments' | 'tax_paid' | 'tax_estimate';

/** Show a facts card only when the wording asks for a business metric. */
export function requestedTaxMateStats(question: string): TaxMateStatSection[] {
  const text = question.toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
  const asksForMetric = /\b(how much|how many|show|check|compare|total|summary|figures|stats|levels|quantity|count|which provider|which network|what are my|what is my|what was my|what were my|how are my|how is my|how did i do|looking|records)\b/.test(text)
    || /\b(sales|revenue|turnover|stock|inventory|cash|payments?)\s+(today|this month|last month|this week|yesterday)\b/.test(text);

  const sections: TaxMateStatSection[] = [];
  const asksSales = /\b(sale|sales|turnover|revenue|income|earned|earnings|sold|made)\b/.test(text)
    && (asksForMetric || /\bhow much did i (make|sell|earn)\b/.test(text) || /\bhow are (my )?sales\b/.test(text));
  const asksStock = /\b(stock|inventory|product|products|units?)\b/.test(text)
    && /\b(stock|inventory|product|products|units?|quantity|low|out|level|levels)\b/.test(text)
    && (asksForMetric || /\b(in stock|low stock|out of stock|stock level)\b/.test(text));
  const asksCash = /\b(cash|drawer|counted|variance|cash close|reconciliation)\b/.test(text)
    && (asksForMetric || /\b(cash counted|counted cash|cash versus|cash vs|cash close)\b/.test(text));
  const asksPayments = /\b(payment|payments|mobile money|mtn|airtel|zamtel|provider|network)\b/.test(text)
    && (asksForMetric || /\b(payment method|mobile money|which provider|which network)\b/.test(text));
  const asksTax = /\b(tax|taxes|taxmate|taxpot)\b/.test(text);
  const asksTaxPaid = asksTax && /\b(paid|payment status|status)\b/.test(text);
  const asksTaxEstimate = asksTax && /\b(estimate|estimated|due|turnover)\b/.test(text)
    || asksTax && /\bhow much\b/.test(text) && !asksTaxPaid;

  if (asksSales) sections.push('sales');
  if (asksStock) sections.push('stock');
  if (asksCash) sections.push('cash');
  if (asksPayments) sections.push('payments');
  if (asksTaxPaid) sections.push('tax_paid');
  if (asksTaxEstimate) sections.push('tax_estimate');
  return sections;
}
