export interface PendingPeriodReceiptItem {
  id: number;
  order_code: string;
  date: string;
  amount: number;
}

export interface PeriodLockBlockError {
  message: string;
  total: number;
  items: PendingPeriodReceiptItem[];
}

export function extractPeriodLockBlockError(error: any): PeriodLockBlockError | null {
  const data = error?.response?.data;
  if (!data || !Array.isArray(data.items) || data.items.length === 0) {
    return null;
  }
  const items: PendingPeriodReceiptItem[] = data.items.map((item: any) => ({
    id: Number(item.id),
    order_code: String(item.order_code || ''),
    date: String(item.date || '').slice(0, 10),
    amount: Number(item.amount || 0),
  }));
  return {
    message: String(data.message || 'Còn khoản thu đơn bán đang chờ xác nhận hoặc bị trả lại.'),
    total: Number(data.total ?? items.length),
    items,
  };
}

export function buildPendingReceiptLink(item: Pick<PendingPeriodReceiptItem, 'id' | 'date'>): string {
  const month = String(item.date || '').slice(0, 7);
  const monthParam = /^\d{4}-\d{2}$/.test(month) ? `&month=${month}` : '';
  return `/finance?tab=INCOME${monthParam}&transaction=${item.id}`;
}
