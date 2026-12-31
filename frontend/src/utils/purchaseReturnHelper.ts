export type PurchaseReturnType =
  | 'VENDOR_RETURN'
  | 'OUTSOURCING_MATERIAL_RETURN';

export type PurchaseReturnStatus =
  | 'DRAFT'
  | 'PENDING_STOCK'
  | 'STOCK_CONFIRMED'
  | 'COMPLETED'
  | 'CANCELLED';

export type PurchaseReturnSettlementMethod =
  | 'DEBT_OFFSET'
  | 'CASH_REFUND'
  | 'NPL_RETURN_ONLY';

export const PURCHASE_RETURN_STATUS_META: Record<
  PurchaseReturnStatus,
  { label: string; color: string }
> = {
  DRAFT: { label: 'Nháp', color: 'default' },
  PENDING_STOCK: { label: 'Chờ Kho xác nhận', color: 'orange' },
  STOCK_CONFIRMED: { label: 'Kho đã xuất/nhập', color: 'blue' },
  COMPLETED: { label: 'Hoàn tất', color: 'green' },
  CANCELLED: { label: 'Đã hủy', color: 'red' },
};

export const PURCHASE_RETURN_TYPE_META: Record<
  PurchaseReturnType,
  { label: string; color: string }
> = {
  VENDOR_RETURN: { label: 'Trả hàng NCC', color: 'volcano' },
  OUTSOURCING_MATERIAL_RETURN: {
    label: 'Nhập hoàn NPL gia công',
    color: 'purple',
  },
};

export const PURCHASE_RETURN_SETTLEMENT_META: Record<
  PurchaseReturnSettlementMethod,
  { label: string; color: string }
> = {
  DEBT_OFFSET: { label: 'Cấn trừ công nợ / ghi có NCC', color: 'blue' },
  CASH_REFUND: { label: 'Tạo phiếu thu NCC hoàn tiền', color: 'gold' },
  NPL_RETURN_ONLY: { label: 'Nhập hoàn NPL (điều chỉnh chi phí)', color: 'cyan' },
};

export const PURCHASE_RETURN_WAREHOUSE_OPTIONS = [
  { value: 'KHO_NPL', label: 'Kho Nguyên Phụ Liệu (KHO_NPL)' },
  { value: 'KHO_TP', label: 'Kho Thành Phẩm (KHO_TP)' },
  { value: 'KHO_BTP', label: 'Kho Bán Thành Phẩm (KHO_BTP)' },
  { value: 'KHO_LOI', label: 'Kho Hàng Lỗi (KHO_LOI)' },
  { value: 'KHO_THANH_LY', label: 'Kho Thanh Lý (KHO_THANH_LY)' },
];

export function round2(value: number): number {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

export function round3(value: number): number {
  return Math.round((Number(value || 0) + Number.EPSILON) * 1000) / 1000;
}

/**
 * Tính số lượng còn được trả / nhập hoàn hiển thị trên UI.
 * Với nhập hoàn NPL gia công, truyền thêm supplierStockQty để lấy min(còn trên PXK, tồn tại xưởng).
 */
export function computeDisplayReturnableQty(
  sourceQty: number,
  committedQty: number,
  supplierStockQty?: number | null,
): number {
  const remaining = Math.max(0, round3(Number(sourceQty || 0) - Number(committedQty || 0)));
  if (supplierStockQty === undefined || supplierStockQty === null) {
    return remaining;
  }
  const supStock = Math.max(0, round3(Number(supplierStockQty || 0)));
  return Math.min(remaining, supStock);
}

export interface VendorReturnSelectionLine {
  key: string;
  label: string;
  child_po_id?: number | null;
  child_po_code?: string | null;
  po_item_id?: number | null;
  goods_receipt_item_id?: number | null;
  returnable_quantity: number;
  selected: boolean;
  quantity: number;
  warehouse_code?: string | null;
}

export interface PooledChildPoSummary {
  id: number;
  po_code: string;
  items: Array<{
    po_item_id: number;
    material_id?: number | null;
    product_id?: number | null;
    unit_price?: number;
    po_unit_price?: number;
    received_quantity?: number;
    returnable_quantity: number;
  }>;
}

export interface PooledChildItemOption {
  value: number;
  label: string;
  child_po_id: number;
  child_po_code: string;
  po_item_id: number;
  unit_price: number;
  received_quantity: number;
  returnable_quantity: number;
}

export function formatPooledChildItemLabel(
  childPoCode: string,
  unitPrice: number,
): string {
  return `${childPoCode} — ${Number(unitPrice || 0).toLocaleString('vi-VN')} ₫`;
}

/**
 * Tạo danh sách lựa chọn dòng PO con kèm đơn giá cho một dòng hàng trên PO gộp.
 */
export function buildPooledChildItemOptions(
  line: { material_id?: number | null; product_id?: number | null },
  childPos: PooledChildPoSummary[],
): PooledChildItemOption[] {
  const options: PooledChildItemOption[] = [];
  for (const child of childPos || []) {
    for (const it of child.items || []) {
      const matchesMaterial =
        line.material_id != null &&
        it.material_id != null &&
        Number(it.material_id) === Number(line.material_id);
      const matchesProduct =
        line.product_id != null &&
        it.product_id != null &&
        Number(it.product_id) === Number(line.product_id);
      if ((line.material_id != null || line.product_id != null) && !matchesMaterial && !matchesProduct) {
        continue;
      }
      const unitPrice = Number(it.unit_price || it.po_unit_price || 0);
      options.push({
        value: Number(it.po_item_id),
        label: formatPooledChildItemLabel(child.po_code, unitPrice),
        child_po_id: Number(child.id),
        child_po_code: child.po_code,
        po_item_id: Number(it.po_item_id),
        unit_price: unitPrice,
        received_quantity: Number(it.received_quantity || 0),
        returnable_quantity: Number(it.returnable_quantity || 0),
      });
    }
  }
  return options;
}

/**
 * Kiểm tra dữ liệu lập phiếu trả hàng NCC (hỗ trợ cả PO thường và PO gộp POOLED).
 * Trả về chuỗi thông báo lỗi tiếng Việt hoặc null nếu hợp lệ.
 */
export function validateVendorReturnDraftSelection(params: {
  lines: VendorReturnSelectionLine[];
  reason: string;
  isPooled?: boolean;
  poItemReturnableMap?: Record<number, number>;
}): string | null {
  if (!params.reason || !params.reason.trim()) {
    return 'Vui lòng nhập lý do trả hàng NCC';
  }

  const selected = (params.lines || []).filter(
    (l) => l.selected && Number(l.quantity || 0) > 0,
  );
  if (selected.length === 0) {
    return 'Vui lòng chọn ít nhất 1 dòng hàng và nhập số lượng trả > 0';
  }

  const sumByReceiptItem = new Map<number, number>();
  const sumByPoItem = new Map<number, number>();

  for (const line of selected) {
    const qty = round3(Number(line.quantity || 0));
    const maxQty = round3(Number(line.returnable_quantity || 0));
    if (!Number.isFinite(qty) || qty <= 0) {
      return `Số lượng trả cho ${line.label} phải lớn hơn 0`;
    }
    if (qty > maxQty + 1e-6) {
      return `Số lượng trả cho ${line.label} (${qty}) vượt quá số còn được trả (${maxQty})`;
    }
    if (params.isPooled && (!line.child_po_id || !line.po_item_id)) {
      return `PO gộp bắt buộc phân bổ dòng "${line.label}" về đúng PO con và dòng PO con`;
    }
    if (line.goods_receipt_item_id) {
      const next = round3((sumByReceiptItem.get(line.goods_receipt_item_id) || 0) + qty);
      sumByReceiptItem.set(line.goods_receipt_item_id, next);
      if (next > maxQty + 1e-6) {
        return `Tổng số lượng trả cho ${line.label} (${next}) vượt quá số còn được trả (${maxQty})`;
      }
    }
    if (line.po_item_id) {
      const next = round3((sumByPoItem.get(line.po_item_id) || 0) + qty);
      sumByPoItem.set(line.po_item_id, next);
      const poMax =
        params.poItemReturnableMap && params.poItemReturnableMap[line.po_item_id] !== undefined
          ? round3(Number(params.poItemReturnableMap[line.po_item_id]))
          : maxQty;
      if (next > poMax + 1e-6) {
        return `Tổng số lượng trả trên dòng PO của ${line.label} (${next}) vượt quá số còn được trả (${poMax})`;
      }
    }
  }

  return null;
}

/**
 * Tổng hợp & kiểm tra phân bổ số lượng trả về các PO con khi lập trên PO gộp (POOLED).
 */
export function allocatePooledReturnByChildPo(
  lines: VendorReturnSelectionLine[],
  childPos: PooledChildPoSummary[],
): {
  error: string | null;
  allocations: Array<{
    child_po_id: number;
    child_po_code: string;
    total_quantity: number;
    items: VendorReturnSelectionLine[];
  }>;
} {
  const poItemReturnableMap: Record<number, number> = {};
  const childCodeMap = new Map<number, string>();
  for (const child of childPos || []) {
    childCodeMap.set(child.id, child.po_code);
    for (const it of child.items || []) {
      poItemReturnableMap[it.po_item_id] = Number(it.returnable_quantity || 0);
    }
  }

  const selected = (lines || []).filter(
    (l) => l.selected && Number(l.quantity || 0) > 0,
  );
  for (const line of selected) {
    if (!line.child_po_id || !line.po_item_id) {
      return {
        error: `PO gộp bắt buộc chọn PO con cho dòng "${line.label}"`,
        allocations: [],
      };
    }
    if (
      poItemReturnableMap[line.po_item_id] === undefined
    ) {
      return {
        error: `Dòng PO #${line.po_item_id} không thuộc PO con đã chọn`,
        allocations: [],
      };
    }
  }

  // Kiểm tra tổng theo từng po_item_id
  const qtyByPoItem = new Map<number, number>();
  for (const line of selected) {
    const pid = Number(line.po_item_id);
    const next = round3((qtyByPoItem.get(pid) || 0) + Number(line.quantity || 0));
    qtyByPoItem.set(pid, next);
    const limit = poItemReturnableMap[pid] ?? 0;
    if (next > limit + 1e-6) {
      return {
        error: `Tổng SL phân bổ cho dòng PO #${pid} (${next}) vượt quá số còn được trả (${limit})`,
        allocations: [],
      };
    }
  }

  const grouped = new Map<
    number,
    { child_po_id: number; child_po_code: string; total_quantity: number; items: VendorReturnSelectionLine[] }
  >();
  for (const line of selected) {
    const cid = Number(line.child_po_id);
    const existing = grouped.get(cid) || {
      child_po_id: cid,
      child_po_code: line.child_po_code || childCodeMap.get(cid) || `PO #${cid}`,
      total_quantity: 0,
      items: [],
    };
    existing.total_quantity = round3(existing.total_quantity + Number(line.quantity || 0));
    existing.items.push(line);
    grouped.set(cid, existing);
  }

  return {
    error: null,
    allocations: Array.from(grouped.values()),
  };
}

export interface MaterialReturnSelectionLine {
  goods_issue_item_id: number;
  label: string;
  returnable_quantity: number;
  selected: boolean;
  quantity: number;
}

export function validateMaterialReturnDraftSelection(params: {
  lines: MaterialReturnSelectionLine[];
  reason: string;
}): string | null {
  if (!params.reason || !params.reason.trim()) {
    return 'Vui lòng nhập lý do nhập hoàn NPL';
  }
  const selected = (params.lines || []).filter(
    (l) => l.selected && Number(l.quantity || 0) > 0,
  );
  if (selected.length === 0) {
    return 'Vui lòng chọn ít nhất 1 NPL và nhập số lượng hoàn > 0';
  }
  for (const line of selected) {
    const qty = round3(Number(line.quantity || 0));
    const maxQty = round3(Number(line.returnable_quantity || 0));
    if (!Number.isFinite(qty) || qty <= 0) {
      return `Số lượng hoàn cho ${line.label} phải lớn hơn 0`;
    }
    if (qty > maxQty + 1e-6) {
      return `Số lượng hoàn cho ${line.label} (${qty}) vượt quá số còn được hoàn (${maxQty})`;
    }
  }
  return null;
}

export interface PurchaseReturnPermissionsInput {
  canCreatePurchase?: boolean;
  canUpdatePurchase?: boolean;
  canDeletePurchase?: boolean;
  canCreateInventory?: boolean;
  canUpdateInventory?: boolean;
  canDeleteInventory?: boolean;
  canCreateProduction?: boolean;
  canUpdateProduction?: boolean;
  canDeleteProduction?: boolean;
  canCreateFinance?: boolean;
  canUpdateFinance?: boolean;
}

export interface PurchaseReturnAvailableActions {
  canEditDraft: boolean;
  canSubmit: boolean;
  canConfirmStock: boolean;
  canSettle: boolean;
  canConvertToDebtOffset: boolean;
  canCancel: boolean;
  canDeleteDraft: boolean;
}

/**
 * Xác định các nút hành động hợp lệ theo trạng thái phiếu trả hàng NCC và quyền RBAC (khớp backend controller).
 */
export function getPurchaseReturnAvailableActions(
  status: PurchaseReturnStatus | string | null | undefined,
  perms: PurchaseReturnPermissionsInput,
  record?: {
    settlement_method?: string | null;
    refund_transaction_status?: string | null;
  } | null,
): PurchaseReturnAvailableActions {
  const canEditPerm = Boolean(
    perms.canUpdatePurchase || perms.canUpdateInventory || perms.canUpdateProduction,
  );
  const canSubmitPerm = Boolean(
    perms.canUpdatePurchase || perms.canCreateInventory || perms.canUpdateProduction,
  );
  const canConfirmStockPerm = Boolean(perms.canCreateInventory);
  const canSettlePerm = Boolean(perms.canCreateFinance || perms.canUpdateFinance);
  const canCancelPerm = Boolean(
    perms.canUpdatePurchase || perms.canDeleteInventory || perms.canUpdateProduction,
  );
  const canDeletePerm = Boolean(
    perms.canDeletePurchase || perms.canDeleteInventory || perms.canDeleteProduction,
  );

  return {
    canEditDraft: status === 'DRAFT' && canEditPerm,
    canSubmit: status === 'DRAFT' && canSubmitPerm,
    canConfirmStock: status === 'PENDING_STOCK' && canConfirmStockPerm,
    canSettle: status === 'STOCK_CONFIRMED' && canSettlePerm,
    canConvertToDebtOffset:
      status === 'COMPLETED' &&
      record?.settlement_method === 'CASH_REFUND' &&
      record.refund_transaction_status === 'DRAFT' &&
      canSettlePerm,
    canCancel: (status === 'DRAFT' || status === 'PENDING_STOCK' || status === 'STOCK_CONFIRMED') && canCancelPerm,
    canDeleteDraft: status === 'DRAFT' && canDeletePerm,
  };
}

export type PurchaseVatBasis = 'POST_VAT' | 'PRE_VAT';

export interface SettlementPlanPreviewInput {
  return_type: PurchaseReturnType | string;
  vat_basis?: PurchaseVatBasis;
  total_goods_amount: number;
  po_breakdown?: Array<{
    po_id: number;
    po_code: string;
    po_total_amount: number;
    po_paid_amount: number;
    pending_draft_refund_amount?: number;
    prior_returned_amount?: number;
    pre_vat_goods_amount?: number;
    goods_amount_with_vat?: number;
    return_amount?: number;
  }>;
}

export function computePurchaseReturnSettlementPreview(
  summary: SettlementPlanPreviewInput | null | undefined,
  shippingFeeRefund: number,
): {
  totalGoodsAmount: number;
  shippingFeeRefund: number;
  totalAmount: number;
  totalOverpaidAmount: number;
  totalUnpaidOffsetAmount: number;
  eligibleMethods: PurchaseReturnSettlementMethod[];
} {
  if (!summary) {
    return {
      totalGoodsAmount: 0,
      shippingFeeRefund: 0,
      totalAmount: 0,
      totalOverpaidAmount: 0,
      totalUnpaidOffsetAmount: 0,
      eligibleMethods: ['DEBT_OFFSET'],
    };
  }

  const totalGoods = round2(Number(summary.total_goods_amount || 0));
  const shipFee = Math.max(0, round2(Number(shippingFeeRefund || 0)));
  const totalAmount = round2(totalGoods + shipFee);

  if (summary.return_type === 'OUTSOURCING_MATERIAL_RETURN') {
    return {
      totalGoodsAmount: totalGoods,
      shippingFeeRefund: shipFee,
      totalAmount,
      totalOverpaidAmount: 0,
      totalUnpaidOffsetAmount: 0,
      eligibleMethods: ['NPL_RETURN_ONLY'],
    };
  }

  const breakdown = summary.po_breakdown || [];
  if (breakdown.length === 0) {
    return {
      totalGoodsAmount: totalGoods,
      shippingFeeRefund: shipFee,
      totalAmount,
      totalOverpaidAmount: 0,
      totalUnpaidOffsetAmount: totalAmount,
      eligibleMethods: ['DEBT_OFFSET'],
    };
  }

  const vatBasis: PurchaseVatBasis =
    summary.vat_basis === 'PRE_VAT' ? 'PRE_VAT' : 'POST_VAT';
  const pickGoodsBasis = (b: NonNullable<SettlementPlanPreviewInput['po_breakdown']>[number]) =>
    vatBasis === 'PRE_VAT'
      ? Number(b.pre_vat_goods_amount ?? b.goods_amount_with_vat ?? b.return_amount ?? 0)
      : Number(b.goods_amount_with_vat ?? b.pre_vat_goods_amount ?? b.return_amount ?? 0);

  const totalWeight = breakdown.reduce(
    (s, b) => s + Math.max(0, pickGoodsBasis(b)),
    0,
  );
  let remainingShip = shipFee;
  let totalOverpaid = 0;
  let totalUnpaid = 0;

  breakdown.forEach((b, idx) => {
    const baseGoods = round2(pickGoodsBasis(b));
    let shipShare = 0;
    if (shipFee > 0) {
      if (idx === breakdown.length - 1) {
        shipShare = round2(Math.max(0, remainingShip));
      } else {
        shipShare =
          totalWeight > 1e-6
            ? round2((shipFee * baseGoods) / totalWeight)
            : round2(shipFee / breakdown.length);
        shipShare = Math.min(remainingShip, Math.max(0, shipShare));
        remainingShip = round2(remainingShip - shipShare);
      }
    }
    const lineReturn = round2(baseGoods + shipShare);
    const effectivePaid = round2(
      Math.max(0, Number(b.po_paid_amount || 0) - Number(b.pending_draft_refund_amount || 0)),
    );
    const netPoAfter = Math.max(
      0,
      round2(Number(b.po_total_amount || 0) - Number(b.prior_returned_amount || 0) - lineReturn),
    );
    const overpaid = Math.min(lineReturn, Math.max(0, round2(effectivePaid - netPoAfter)));
    const unpaid = round2(Math.max(0, lineReturn - overpaid));
    totalOverpaid = round2(totalOverpaid + overpaid);
    totalUnpaid = round2(totalUnpaid + unpaid);
  });

  return {
    totalGoodsAmount: totalGoods,
    shippingFeeRefund: shipFee,
    totalAmount,
    totalOverpaidAmount: totalOverpaid,
    totalUnpaidOffsetAmount: totalUnpaid,
    eligibleMethods: totalOverpaid > 1e-6 ? ['DEBT_OFFSET', 'CASH_REFUND'] : ['DEBT_OFFSET'],
  };
}

export interface SupplierReturnMetrics {
  debtReducedAmount: number;
  pendingRefundAmount: number;
  awaitingSettlementAmount: number;
  awaitingSettlementCount: number;
  totalReturnsCount: number;
}

/**
 * Tổng hợp số liệu trả hàng NCC & hoàn tiền theo từng nhà cung cấp để hiển thị tại SuppliersPage.
 */
export function aggregateSupplierReturnMetrics(
  returns: any[],
  draftRefundTxIds?: Set<number>,
): Record<number, SupplierReturnMetrics> {
  const map: Record<number, SupplierReturnMetrics> = {};
  for (const r of returns || []) {
    const supId = Number(r?.supplier_id || r?.supplier?.id || 0);
    if (!supId) continue;
    if (!map[supId]) {
      map[supId] = {
        debtReducedAmount: 0,
        pendingRefundAmount: 0,
        awaitingSettlementAmount: 0,
        awaitingSettlementCount: 0,
        totalReturnsCount: 0,
      };
    }
    const entry = map[supId];
    if (r.status !== 'CANCELLED') {
      entry.totalReturnsCount += 1;
    }
    if (r.status === 'STOCK_CONFIRMED') {
      entry.awaitingSettlementCount += 1;
      entry.awaitingSettlementAmount = round2(
        entry.awaitingSettlementAmount + Number(r.total_amount || 0),
      );
    }
    if (r.status === 'COMPLETED' && r.return_type === 'VENDOR_RETURN') {
      entry.debtReducedAmount = round2(
        entry.debtReducedAmount + Number(r.debt_reduced_amount || 0),
      );
      const refundAmt = Number(r.refund_amount || 0);
      if (refundAmt > 1e-6 && r.settlement_method === 'CASH_REFUND') {
        const isStillDraft = draftRefundTxIds
          ? Boolean(r.finance_transaction_id && draftRefundTxIds.has(Number(r.finance_transaction_id)))
          : false;
        if (isStillDraft) {
          entry.pendingRefundAmount = round2(entry.pendingRefundAmount + refundAmt);
        }
      }
    }
  }
  return map;
}
