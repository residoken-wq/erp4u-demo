export function buildFinanceSalesReturnsUrl(status?: string, search?: string): string {
  const params: string[] = ['limit_mode=1'];
  if (status && status !== 'ALL') params.push('status=' + encodeURIComponent(status));
  const q = (search || '').trim();
  if (q) params.push('search=' + encodeURIComponent(q));
  return '/finance/sales-returns?' + params.join('&');
}

export interface FinanceReturnsPage {
  rows: any[];
  capInfo: { shown: number; total: number } | null;
}

export function parseFinanceSalesReturns(data: any): FinanceReturnsPage {
  const rows = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
  const capInfo = data?.truncated
    ? { shown: rows.length, total: Number(data.total) || rows.length }
    : null;
  return { rows, capInfo };
}
