export interface RoutingConflictPayload {
  code?: string;
  productName?: string;
  processName?: string;
  currentSupplierName?: string;
  message?: string | string[];
}

export interface RoutingConfirmPrompt {
  title: string;
  content: string;
}

export function formatVndAmount(price: number | string | null | undefined): string {
  const num = Number(price);
  if (!Number.isFinite(num)) return '0';
  return num.toLocaleString('vi-VN');
}

export function parseVndInput(value: string | number | undefined | null): number {
  const raw = String(value ?? '').replace(/,/g, '').replace(/[^\d.-]/g, '');
  if (!raw || raw === '-' || raw === '.') return 0;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function buildRoutingConfirmPrompt(
  payload: RoutingConflictPayload | null | undefined,
  supplierName: string | null | undefined,
  price: number | string | null | undefined,
): RoutingConfirmPrompt | null {
  const code = payload?.code;
  if (code !== 'ROUTING_STEP_UNASSIGNED' && code !== 'ROUTING_STEP_MISSING') {
    return null;
  }

  const productLabel = payload?.productName || 'sản phẩm này';
  const processLabel = payload?.processName || 'công đoạn này';
  const supplierLabel = supplierName || 'xưởng này';
  const priceText = formatVndAmount(price);

  if (code === 'ROUTING_STEP_UNASSIGNED') {
    return {
      title: 'Xác nhận gán xưởng vào quy trình sản phẩm',
      content: `Công đoạn ${processLabel} của sản phẩm ${productLabel} chưa gắn xưởng. Thêm vào quy trình sản phẩm với xưởng ${supplierLabel}, giá ${priceText} ₫? Giá thành sản phẩm sẽ tính thêm chi phí này.`,
    };
  }

  return {
    title: 'Xác nhận thêm công đoạn vào quy trình sản phẩm',
    content: `Sản phẩm ${productLabel} chưa có công đoạn ${processLabel}. Thêm vào quy trình sản phẩm với xưởng ${supplierLabel}, giá ${priceText} ₫? Giá thành sản phẩm sẽ tính thêm chi phí này.`,
  };
}

export function extractSupplierPriceErrorMessage(
  error: any,
  fallback = 'Lỗi thêm giá',
): string {
  const raw = error?.response?.data?.message;
  if (Array.isArray(raw)) {
    const joined = raw.map((item) => String(item ?? '').trim()).filter(Boolean).join(', ');
    if (joined) return joined;
  }
  if (typeof raw === 'string' && raw.trim()) {
    return raw.trim();
  }
  return fallback;
}
