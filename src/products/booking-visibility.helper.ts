import { StreamableFile } from '@nestjs/common';
import { Stream } from 'node:stream';
import { EntitlementProvider } from '../common/packages/entitlement-provider.interface';
import { PackageKey } from '../common/packages/package.registry';
import { PermissionCacheService } from '../auth/permission-cache.service';

export const BOOKING_FIELDS = [
  'booking_stock',
  'approved_booking_stock',
  'display_booking_stock',
  'display_approved_booking_stock',
] as const;

/** Booking thô & booking động: cần gói Sản xuất và PRODUCTION:view; thiếu thì ẩn trường (không lỗi). */
export async function canSeeBooking(
  user: any,
  entitlements?: EntitlementProvider,
  permCacheService?: PermissionCacheService,
): Promise<boolean> {
  if (!user || !entitlements || !permCacheService) return false;
  const groupId = user.groupId || user.group_id;
  if (!groupId) return false;
  if (!(await entitlements.isEnabled(PackageKey.PRODUCTION))) return false;
  return permCacheService.hasAny(groupId, [{ module: 'PRODUCTION', action: 'view' }]);
}

/**
 * Công thức khả dụng cho sản phẩm thường (khớp FE salesPayStockHelpers.calculateAvailableStock & SalesDeliveries):
 * `max(0, max(0, quantity_in_stock) - max(max(0, booking_stock), max(0, approved_booking_stock)))`.
 */
export function computeSingleAvailableStock(product: {
  quantity_in_stock?: unknown;
  booking_stock?: unknown;
  approved_booking_stock?: unknown;
} | null | undefined): number {
  if (!product) return 0;
  const total = Math.max(0, Number(product.quantity_in_stock) || 0);
  const tempBooking = Math.max(0, Number(product.booking_stock) || 0);
  const approvedBooking = Math.max(0, Number(product.approved_booking_stock) || 0);
  return Math.max(0, total - Math.max(tempBooking, approvedBooking));
}

/**
 * Công thức khả dụng cho COMBO theo từng thành phần (khớp SalesDeliveries.tsx & bookItems):
 * `min_c floor(available(child_c) / quantity_c)`; combo rỗng trả 0.
 */
export function computeComboAvailableStock(
  components: Array<{ quantity?: unknown; child_product?: any }> | null | undefined,
): number {
  if (!Array.isArray(components) || components.length === 0) return 0;
  let minAvailable = Infinity;
  for (const comp of components) {
    const childAvailable = computeSingleAvailableStock(comp?.child_product);
    const reqQty = Number(comp?.quantity) || 1;
    const possible = Math.floor(childAvailable / reqQty);
    if (possible < minAvailable) minAvailable = possible;
  }
  return minAvailable === Infinity ? 0 : minAvailable;
}

/** Gắn `available_stock` cho danh sách sản phẩm trước khi ẩn trường booking. */
export function attachAvailableStockToProducts(
  products: any[],
  componentsByProduct?: Map<number, Array<{ quantity?: unknown; child_product?: any }>>,
): void {
  if (!Array.isArray(products)) return;
  for (const product of products) {
    if (!product || typeof product !== 'object') continue;
    if (product.product_type === 'COMBO') {
      const components = componentsByProduct?.get(Number(product.id))
        ?? (Array.isArray(product.components) ? product.components : undefined);
      if (components !== undefined) {
        product.available_stock = computeComboAvailableStock(components);
      } else if (Array.isArray(product.combo_components) && product.combo_components.length === 0) {
        product.available_stock = 0;
      } else {
        product.available_stock = computeSingleAvailableStock(product);
      }
    } else {
      product.available_stock = computeSingleAvailableStock(product);
    }
  }
}

const BOOKING_FIELD_SET = new Set<string>(BOOKING_FIELDS);

function isOpaqueObject(val: object): boolean {
  if (val instanceof Date || val instanceof RegExp) return true;
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(val)) return true;
  if (val instanceof ArrayBuffer || ArrayBuffer.isView(val)) return true;
  if (val instanceof StreamableFile || val instanceof Stream) return true;
  return false;
}

/**
 * Quét nhanh (không clone/mutate) xem payload có chứa bất kỳ khoá booking nào ở mọi cấp hay không.
 */
export function hasBookingFields(data: unknown, seen = new WeakSet<object>()): boolean {
  if (data === null || data === undefined || typeof data !== 'object') {
    return false;
  }
  if (isOpaqueObject(data) || seen.has(data)) {
    return false;
  }
  seen.add(data);

  if (Array.isArray(data)) {
    for (let i = 0; i < data.length; i++) {
      if (hasBookingFields(data[i], seen)) return true;
    }
    return false;
  }

  for (const key of Object.keys(data)) {
    if (BOOKING_FIELD_SET.has(key)) return true;
    const val = (data as Record<string, unknown>)[key];
    if (val && typeof val === 'object' && hasBookingFields(val, seen)) {
      return true;
    }
  }
  return false;
}

/**
 * Sản phẩm lồng trong đơn/phiếu thường chưa có `available_stock`. Nếu chỉ gỡ booking thì FE
 * coi cả tồn kho là khả dụng (cao hơn thật), nên tính sẵn số khả dụng trước khi gỡ.
 */
function deriveMissingAvailableStock(row: Record<string, any>): number | undefined {
  if (row.available_stock !== undefined && row.available_stock !== null) return undefined;
  if (row.quantity_in_stock === undefined || row.quantity_in_stock === null) return undefined;
  if (row.booking_stock === undefined && row.approved_booking_stock === undefined) return undefined;
  if (row.product_type === 'COMBO' && Array.isArray(row.components)
    && row.components.every((c: any) => c?.child_product)) {
    return computeComboAvailableStock(row.components);
  }
  return computeSingleAvailableStock(row);
}

/**
 * Đệ quy gỡ toàn bộ trường booking (`booking_stock`, `approved_booking_stock`, `display_*`).
 * Luôn clone nông đối tượng/mảng để không làm hỏng dữ liệu trong cache hoặc tham chiếu dùng chung.
 */
export function stripBookingFields<T>(data: T, seen = new WeakMap<object, unknown>()): T {
  if (data === null || data === undefined || typeof data !== 'object') {
    return data;
  }
  if (isOpaqueObject(data as object)) {
    return data;
  }
  if (seen.has(data as object)) {
    return seen.get(data as object) as T;
  }

  if (Array.isArray(data)) {
    const cloned: unknown[] = new Array(data.length);
    seen.set(data as object, cloned);
    for (let i = 0; i < data.length; i++) {
      cloned[i] = stripBookingFields(data[i], seen);
    }
    return cloned as unknown as T;
  }

  const proto = Object.getPrototypeOf(data);
  const cloned: Record<string, unknown> = proto && proto !== Object.prototype ? Object.create(proto) : {};
  seen.set(data as object, cloned);
  for (const [key, val] of Object.entries(data as Record<string, unknown>)) {
    if (BOOKING_FIELD_SET.has(key)) continue;
    cloned[key] = val && typeof val === 'object' ? stripBookingFields(val, seen) : val;
  }
  const available = deriveMissingAvailableStock(data as Record<string, any>);
  if (available !== undefined) cloned.available_stock = available;
  return cloned as T;
}

/** Ẩn trường booking nếu user thiếu gói Sản xuất hoặc quyền PRODUCTION:view. */
export async function sanitizeBookingForUser<T>(
  user: any,
  data: T,
  entitlements?: EntitlementProvider,
  permCacheService?: PermissionCacheService,
): Promise<T> {
  if (!data) return data;
  return (await canSeeBooking(user, entitlements, permCacheService))
    ? data
    : stripBookingFields(data);
}
