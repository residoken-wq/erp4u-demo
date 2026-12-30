export interface InvoiceDraftProductInfo {
  value?: string;
  unit?: string;
}

export interface InvoiceDraftItem {
  id: string | number;
  key: string | number;
  sku: string;
  productName: string;
  unit: string;
  unit_price: number;
  order_quantity: number;
  already_invoiced_quantity: number;
  remaining_quantity: number;
  quantity: number;
  total: number;
}

function getOrderItemKey(item: any): string {
  return item?.sku || item?.vat_content || item?.product?.name || '';
}

function getInvoiceItemLineId(item: any): string | number | null {
  const raw = item?.sales_order_item_id ?? item?.order_item_id ?? item?.orderItemId ?? item?.id;
  if (raw === undefined || raw === null || String(raw) === '') return null;
  return raw;
}

/**
 * Tạo danh sách dòng nháp xuất hoá đơn VAT từ dòng đơn và các hoá đơn cũ (bỏ qua hoá đơn đã huỷ status = 5).
 * Khi một SKU có nhiều dòng đơn: ưu tiên khớp theo id dòng nếu hoá đơn cũ có lưu id, phần còn lại
 * rót lần lượt theo thứ tự dòng của đơn thay vì trừ toàn bộ vào từng dòng.
 */
export function buildInvoiceDraftItems(
  orderItems: readonly any[],
  invoices: readonly any[],
  products: readonly InvoiceDraftProductInfo[] = [],
): InvoiceDraftItem[] {
  const items = Array.isArray(orderItems) ? orderItems : [];
  const invList = Array.isArray(invoices) ? invoices : [];

  const orderIndexById = new Map<string, number>();
  items.forEach((item, idx) => {
    if (item?.id !== undefined && item?.id !== null && String(item.id) !== '') {
      orderIndexById.set(String(item.id), idx);
    }
  });

  const invoicedByIndex = new Array<number>(items.length).fill(0);
  const poolByKey = new Map<string, number>();

  for (const inv of invList) {
    if (!inv || Number(inv.invoiceStatus) === 5) continue;

    if (Array.isArray(inv.items) && inv.items.length > 0) {
      for (const invItem of inv.items) {
        if (invItem?.kind && invItem.kind !== 'GOODS') continue;
        const qty = Number(invItem?.quantity) || 0;
        if (qty <= 0) continue;

        const lineId = getInvoiceItemLineId(invItem);
        const matchedIdx = lineId !== null ? orderIndexById.get(String(lineId)) : undefined;
        // Id chỉ đáng tin khi cùng mã hàng: hoá đơn cũ có thể lưu id của hệ thống khác.
        if (matchedIdx !== undefined && (!invItem.sku || invItem.sku === items[matchedIdx].sku)) {
          invoicedByIndex[matchedIdx] += qty;
          continue;
        }

        const key = invItem?.sku || invItem?.productName || '';
        if (key) {
          poolByKey.set(key, (poolByKey.get(key) || 0) + qty);
        }
      }
    } else {
      // Hoá đơn cũ không có mảng items: coi như đã xuất toàn bộ số lượng từng dòng đơn
      items.forEach((item, idx) => {
        if (getOrderItemKey(item)) {
          invoicedByIndex[idx] += Number(item?.quantity) || 0;
        }
      });
    }
  }

  // Rót phần đã xuất không gắn id dòng lần lượt theo thứ tự dòng cùng key
  const lastIndexByKey = new Map<string, number>();
  items.forEach((item, idx) => {
    const key = getOrderItemKey(item);
    if (!key) return;
    lastIndexByKey.set(key, idx);

    const remainingPool = poolByKey.get(key) || 0;
    if (remainingPool <= 0) return;

    const orderQty = Number(item?.quantity) || 0;
    const capacity = Math.max(0, orderQty - invoicedByIndex[idx]);
    const allocate = Math.min(capacity, remainingPool);
    if (allocate > 0) {
      invoicedByIndex[idx] += allocate;
      poolByKey.set(key, remainingPool - allocate);
    }
  });

  // Nếu tổng đã xuất vượt tổng đặt của SKU, dồn phần dư vào dòng cuối cùng của SKU đó
  poolByKey.forEach((leftover, key) => {
    if (leftover <= 0) return;
    const lastIdx = lastIndexByKey.get(key);
    if (lastIdx !== undefined) {
      invoicedByIndex[lastIdx] += leftover;
    }
  });

  return items.map((item, idx) => {
    const orderQty = Number(item?.quantity) || 0;
    const invoicedQty = invoicedByIndex[idx] || 0;
    const remainingQty = Math.max(0, orderQty - invoicedQty);
    const unitPrice = Number(item?.unit_price) || 0;
    const defaultQty = invList.length === 0 ? orderQty : remainingQty;
    const prodInfo = products.find((p) => p.value === (item?.product?.sku || item?.sku));
    const itemUnit = (item?.unit && String(item.unit).trim()) || item?.product?.unit || prodInfo?.unit || 'Cái';

    return {
      id: item?.id || `draft-${idx}`,
      key: item?.key || `draft-${idx}`,
      sku: item?.sku || '',
      productName: item?.vat_content || item?.product?.name || item?.sku || 'Sản phẩm',
      unit: itemUnit,
      unit_price: unitPrice,
      order_quantity: orderQty,
      already_invoiced_quantity: invoicedQty,
      remaining_quantity: remainingQty,
      quantity: defaultQty,
      total: defaultQty * unitPrice,
    };
  });
}
