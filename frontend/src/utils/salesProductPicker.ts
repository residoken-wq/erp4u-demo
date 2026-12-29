export interface SalesProductCatalogRow {
  id?: number;
  sku?: string;
  name?: string;
  base_price?: number | string | null;
  unit?: string | null;
  customer_description?: string | null;
  vat_description?: string | null;
  product_type?: string | null;
  image_url?: string | null;
  quantity_in_stock?: number | string | null;
  available_stock?: number | string | null;
  booking_stock?: number | string | null;
  approved_booking_stock?: number | string | null;
  combo_components?: Array<{ child_id?: number; quantity?: number }> | null;
  manage_stock?: boolean | null;
  track_inventory?: boolean | null;
  is_service?: boolean | null;
}

export interface SalesProductOption {
  label: string;
  value: string;
  price: number;
  unit?: string;
  description?: string;
  vat_description?: string;
  type?: string;
  image_url?: string;
  quantity_in_stock?: number | string | null;
  available_stock?: number | string | null;
  booking_stock?: number | string | null;
  approved_booking_stock?: number | string | null;
  combo_components?: Array<{ child_id?: number; quantity?: number }> | null;
  manage_stock?: boolean | null;
  track_inventory?: boolean | null;
  is_service?: boolean | null;
}

export interface ProductPickerOptionInput {
  label?: unknown;
  value?: unknown;
  unit?: string | null;
  type?: string | null;
  product_type?: string | null;
  quantity_in_stock?: number | string | null;
  available_stock?: number | string | null;
  booking_stock?: number | string | null;
  approved_booking_stock?: number | string | null;
  combo_components?: Array<{ child_id?: number; quantity?: number }> | null;
  manage_stock?: boolean | null;
  track_inventory?: boolean | null;
  is_service?: boolean | null;
}

export interface ProductPickerStockDisplay {
  visible: boolean;
  managesStock: boolean;
  text: string;
  isLowOrEmpty: boolean;
  tooltip?: string;
  totalStock: number | null;
  reservedStock: number;
  availableStock: number | null;
}

const NON_INVENTORY_TYPES = new Set(['SERVICE', 'DICH_VU', 'NON_STOCK']);

function toFiniteNumber(value: unknown): number | null {
  if (value === undefined || value === null || value === '' || typeof value === 'boolean') {
    return null;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/**
 * Map `/products` API rows into option objects consumed by `SalesOrderDetail` and `SalesOrderItemsTable`.
 */
export function mapSalesProductCatalog(rows: unknown): SalesProductOption[] {
  if (!Array.isArray(rows)) return [];
  return rows.map((p: SalesProductCatalogRow) => ({
    label: p.name ?? '',
    value: p.sku ?? '',
    price: Number(p.base_price) || 0,
    unit: p.unit ?? undefined,
    description: p.customer_description ?? undefined,
    vat_description: p.vat_description ?? undefined,
    type: p.product_type ?? undefined,
    image_url: p.image_url ?? undefined,
    quantity_in_stock: p.quantity_in_stock,
    available_stock: p.available_stock,
    booking_stock: p.booking_stock,
    approved_booking_stock: p.approved_booking_stock,
    combo_components: p.combo_components,
    manage_stock: p.manage_stock,
    track_inventory: p.track_inventory,
    is_service: p.is_service,
  }));
}

/**
 * Filter product picker options strictly by product name (`label`) or SKU (`value`),
 * ignoring any rendered stock label.
 */
export function filterSalesProductOption(
  input: string,
  option?: { label?: unknown; value?: unknown },
): boolean {
  const labelStr = String(option?.label ?? '').toLowerCase();
  const valueStr = String(option?.value ?? '').toLowerCase();
  const searchStr = String(input ?? '').toLowerCase();
  return labelStr.includes(searchStr) || valueStr.includes(searchStr);
}

/**
 * Build the right-aligned stock label metadata for an option in the SO product picker.
 */
export function buildProductPickerStockDisplay(
  product: ProductPickerOptionInput | null | undefined,
  options: { canViewStock: boolean },
): ProductPickerStockDisplay {
  if (!options.canViewStock) {
    return {
      visible: false,
      managesStock: false,
      text: '',
      isLowOrEmpty: false,
      totalStock: null,
      reservedStock: 0,
      availableStock: null,
    };
  }

  const rawType = String(product?.type ?? product?.product_type ?? '').trim().toUpperCase();
  const isUnmanagedCombo =
    rawType === 'COMBO' &&
    Array.isArray(product?.combo_components) &&
    product.combo_components.length === 0;
  const isUnmanaged =
    NON_INVENTORY_TYPES.has(rawType) ||
    product?.is_service === true ||
    product?.manage_stock === false ||
    product?.track_inventory === false ||
    isUnmanagedCombo;

  const totalStock = toFiniteNumber(product?.quantity_in_stock);

  if (isUnmanaged || totalStock === null) {
    return {
      visible: true,
      managesStock: false,
      text: '—',
      isLowOrEmpty: false,
      totalStock: null,
      reservedStock: 0,
      availableStock: null,
    };
  }

  const precomputedAvailable = toFiniteNumber(product?.available_stock);
  const rawTempBooking = toFiniteNumber(product?.booking_stock);
  const rawApprovedBooking = toFiniteNumber(product?.approved_booking_stock);
  const hasBookingFields = rawTempBooking !== null || rawApprovedBooking !== null;

  const unit = String(product?.unit ?? '').trim();
  const unitSuffix = unit ? ` ${unit}` : '';

  if (precomputedAvailable !== null) {
    if (totalStock > 0 && precomputedAvailable < totalStock) {
      const reservedStock = hasBookingFields
        ? Math.max(Math.max(0, rawTempBooking ?? 0), Math.max(0, rawApprovedBooking ?? 0))
        : Math.max(0, totalStock - precomputedAvailable);
      const tooltip = hasBookingFields
        ? `Tồn kho − đã giữ cho đơn khác (${totalStock.toLocaleString('vi-VN')} − ${reservedStock.toLocaleString('vi-VN')})`
        : 'Tồn kho khả dụng (đã trừ giữ chỗ cho đơn khác)';
      return {
        visible: true,
        managesStock: true,
        text: `Còn: ${precomputedAvailable.toLocaleString('vi-VN')}${unitSuffix}`,
        isLowOrEmpty: precomputedAvailable <= 0,
        tooltip,
        totalStock,
        reservedStock,
        availableStock: precomputedAvailable,
      };
    }

    return {
      visible: true,
      managesStock: true,
      text: `Tồn: ${totalStock.toLocaleString('vi-VN')}${unitSuffix}`,
      isLowOrEmpty: totalStock <= 0,
      totalStock,
      reservedStock: 0,
      availableStock: totalStock < 0 ? totalStock : precomputedAvailable,
    };
  }

  const tempBooking = Math.max(0, rawTempBooking ?? 0);
  const approvedBooking = Math.max(0, rawApprovedBooking ?? 0);
  const reservedStock = hasBookingFields ? Math.max(tempBooking, approvedBooking) : 0;

  if (reservedStock > 0) {
    const availableStock = totalStock - reservedStock;
    return {
      visible: true,
      managesStock: true,
      text: `Còn: ${availableStock.toLocaleString('vi-VN')}${unitSuffix}`,
      isLowOrEmpty: availableStock <= 0,
      tooltip: `Tồn kho − đã giữ cho đơn khác (${totalStock.toLocaleString('vi-VN')} − ${reservedStock.toLocaleString('vi-VN')})`,
      totalStock,
      reservedStock,
      availableStock,
    };
  }

  return {
    visible: true,
    managesStock: true,
    text: `Tồn: ${totalStock.toLocaleString('vi-VN')}${unitSuffix}`,
    isLowOrEmpty: totalStock <= 0,
    totalStock,
    reservedStock: 0,
    availableStock: totalStock,
  };
}
