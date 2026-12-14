/**
 * DEL-SOFT: xử lý lỗi xoá danh mục đã phát sinh chứng từ (409) và thao tác Ngừng sử dụng / Kích hoạt lại.
 */

export type CatalogResource = 'customers' | 'suppliers' | 'products' | 'materials';

export const CATALOG_IN_USE_FALLBACK =
  'Bản ghi đã phát sinh chứng từ nên không thể xoá. Hãy dùng "Ngừng sử dụng" để ẩn khỏi danh sách.';

/** Lỗi 409 khi xoá danh mục đang được chứng từ tham chiếu. */
export function isCatalogInUseError(err: any): boolean {
  return err?.response?.status === 409;
}

/** Thông báo dễ hiểu cho lỗi xoá danh mục. */
export function catalogDeleteErrorMessage(err: any, fallback = 'Không xoá được bản ghi'): string {
  const data = err?.response?.data;
  const raw = data?.message;
  const msg = Array.isArray(raw) ? raw.join(', ') : typeof raw === 'string' ? raw : '';
  if (isCatalogInUseError(err)) return msg || CATALOG_IN_USE_FALLBACK;
  return msg || fallback;
}

export function catalogActivePath(resource: CatalogResource, id: number | string, active: boolean): string {
  return `/${resource}/${id}/${active ? 'reactivate' : 'deactivate'}`;
}

/** Bản ghi đang ngừng dùng (is_active === false; thiếu cột coi như đang dùng). */
export function isCatalogInactive(row: { is_active?: boolean | null } | null | undefined): boolean {
  return row?.is_active === false;
}

/** Danh sách quản lý: hiện cả bản ghi ngừng dùng khi bật tuỳ chọn. */
export function catalogListParams(showInactive: boolean): Record<string, string> {
  return showInactive ? { include_inactive: 'true' } : {};
}

/** Cảnh báo khi ngừng dùng mặt hàng còn tồn kho (dựa trên quantity_in_stock đã có trong danh sách). */
export function catalogStockWarning(row: { quantity_in_stock?: number | string | null } | null | undefined): string | null {
  const qty = Number(row?.quantity_in_stock ?? 0);
  if (!Number.isFinite(qty) || qty === 0) return null;
  return `Mặt hàng còn tồn ${qty.toLocaleString('vi-VN')}. Sau khi ngừng dùng vẫn xem và điều chỉnh được ở màn Tồn kho.`;
}

/** Cảnh báo khi ngừng dùng khách hàng / NCC còn công nợ. */
export function catalogDebtWarning(debt: number | string | null | undefined): string | null {
  const value = Number(debt ?? 0);
  if (!Number.isFinite(value) || Math.abs(value) < 1) return null;
  return `Còn công nợ ${Math.round(value).toLocaleString('vi-VN')} đ. Bật "Hiện bản ghi ngừng dùng" để xem lại sau khi ngừng.`;
}

export const INACTIVE_CATALOG_SUFFIX = ' (ngừng dùng)';

/**
 * Chứng từ cũ: danh sách lựa chọn chỉ có bản ghi đang dùng, nên giá trị hiện tại (vd. NCC đã ngừng dùng)
 * có thể không có trong options và Select hiện mã thô. Gộp giá trị hiện tại vào options, gắn nhãn "(ngừng dùng)"
 * khi bản ghi có is_active === false.
 */
export function withCurrentCatalogOption<O extends { value?: unknown }>(
  options: O[],
  value: string | number | null | undefined,
  row?: { name?: string | null; is_active?: boolean | null } | null,
): Array<O | { label: string; value: string | number }> {
  if (value === null || value === undefined || value === '') return options;
  if (options.some((o) => o.value === value)) return options;
  const name = row?.name || String(value);
  return [...options, { label: isCatalogInactive(row) ? `${name}${INACTIVE_CATALOG_SUFFIX}` : name, value }];
}
