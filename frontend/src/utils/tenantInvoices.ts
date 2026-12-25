export interface TenantInvoiceSummary {
  id: string;
  number: string;
  status: string;
  amount: number;
  currency: string;
  issued_at: string | null;
  due_at: string | null;
  paid_at: string | null;
  payment_instructions?: string | null;
}

const STATUS: Record<string, { text: string; color: string }> = {
  open: { text: 'Chờ thanh toán', color: 'warning' },
  paid: { text: 'Đã thanh toán', color: 'success' },
  void: { text: 'Đã huỷ', color: 'default' },
};

export const invoiceStatusInfo = (status: string): { text: string; color: string } =>
  STATUS[status] ?? { text: status, color: 'default' };

/** Số tiền hiển thị: VND dùng dấu chấm ngăn cách, đơn vị khác ghi mã tiền tệ. */
export const formatInvoiceAmount = (amount: number, currency: string): string => {
  const n = Number.isFinite(amount) ? amount : 0;
  const body = Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return !currency || currency.toUpperCase() === 'VND' ? `${body} ₫` : `${body} ${currency.toUpperCase()}`;
};

/** Chỉ hiển thị mục hoá đơn khi có quyền và có dữ liệu. */
export const shouldShowInvoices = (canView: boolean, invoices: unknown[] | null | undefined): boolean =>
  canView && Array.isArray(invoices) && invoices.length > 0;
