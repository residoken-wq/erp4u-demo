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
