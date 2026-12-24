import { EntityManager } from 'typeorm';

const TERMINAL_ORDER_STATUSES = new Set(['COMPLETED', 'CANCELLED']);

function round2(value: number): number {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

function getSafeRepo(manager: EntityManager | undefined, entityName: string): any | null {
  if (!manager || typeof manager.getRepository !== 'function') return null;
  try {
    const repo = manager.getRepository<any>(entityName);
    return repo && typeof repo.find === 'function' ? repo : null;
  } catch {
    return null;
  }
}

async function hasConfirmedDirectIssue(order: any, manager: EntityManager): Promise<boolean> {
  const giRepo = getSafeRepo(manager, 'GoodsIssue');
  if (giRepo) {
    const issues = await giRepo.find({ where: { production_order_id: order.id } });
    if ((issues || []).some((gi: any) => gi?.status === 'CONFIRMED' || gi?.status === 'DELIVERED')) {
      return true;
    }
  }

  const allocRepo = getSafeRepo(manager, 'ProductionOrderIssueAllocation');
  if (allocRepo) {
    const allocs = await allocRepo.find({ where: { production_order_id: order.id } });
    if ((allocs || []).some((al: any) => Number(al?.allocated_quantity || 0) > 0)) {
      return true;
    }
  }

  return false;
}

async function hasRecordedConsumption(order: any, manager: EntityManager): Promise<boolean> {
  const consItemRepo = getSafeRepo(manager, 'ProductionConsumptionItem');
  if (consItemRepo) {
    const items = await consItemRepo.find({ where: { production_order_id: order.id } });
    if ((items || []).some((it: any) => Number(it?.quantity || 0) > 0)) {
      return true;
    }
  }

  const consRepo = getSafeRepo(manager, 'ProductionConsumption');
  if (consRepo) {
    const vouchers = await consRepo.find({ where: { production_order_id: order.id }, relations: ['items'] });
    for (const v of vouchers || []) {
      const items = v.items || [];
      if (items.length === 0 || items.some((it: any) => Number(it?.quantity || 0) > 0)) {
        return true;
      }
    }
  }

  return false;
}

async function getReceivedQuantity(order: any, manager: EntityManager): Promise<number> {
  const byReceiptItem = new Map<number, number>();

  const allocRepo = getSafeRepo(manager, 'ProductionOrderReceiptAllocation');
  if (allocRepo) {
    const allocs = await allocRepo.find({
      where: { production_order_id: order.id, product_id: order.product_id },
    });
    for (const al of allocs || []) {
      if (al.goods_receipt_item_id != null) {
        byReceiptItem.set(Number(al.goods_receipt_item_id), Number(al.allocated_quantity || 0));
      }
    }
  }

  const receiptRepo = getSafeRepo(manager, 'GoodsReceipt');
  if (receiptRepo) {
    const receipts = await receiptRepo.find({
      where: [
        { status: 'COMPLETED', production_order_id: order.id },
        { status: 'COMPLETED', items: { production_order_id: order.id } },
        ...(order.completion_receipt_id != null
          ? [{ status: 'COMPLETED', id: order.completion_receipt_id }]
          : []),
      ],
      relations: ['items'],
    });
    for (const receipt of receipts || []) {
      for (const item of receipt.items || []) {
        if (Number(item.product_id) !== Number(order.product_id)) continue;
        const linkedOrder = item.production_order_id ?? receipt.production_order_id;
        if (
          Number(linkedOrder) === Number(order.id) ||
          (receipt.id === order.completion_receipt_id && linkedOrder == null && !byReceiptItem.has(Number(item.id)))
        ) {
          byReceiptItem.set(Number(item.id), Number(item.quantity || 0));
        }
      }
    }
  }

  let stockImportTotal = 0;
  const historyRepo = getSafeRepo(manager, 'StockHistory');
  if (historyRepo && order.code) {
    const imports = await historyRepo.find({
      where: {
        type: 'IMPORT',
        item_type: 'PRODUCT',
        item_id: order.product_id,
        reference_code: order.code,
      },
    });
    stockImportTotal = (imports || []).reduce(
      (sum: number, row: any) => sum + Number(row?.quantity || 0),
      0,
    );
  }

  const receiptTotal = Array.from(byReceiptItem.values()).reduce((sum, q) => sum + q, 0);
  const actualField = Number(order.actual_received_quantity || 0);
  return Math.max(round2(receiptTotal + stockImportTotal), round2(actualField));
}

/**
 * Tính lại trạng thái lệnh sản xuất từ dữ liệu thật (đã xuất NPL, đã nhập TP, tiêu hao)
 * trong cùng transaction. Không bao giờ hạ trạng thái COMPLETED hoặc CANCELLED.
 */
export async function recalculateProductionOrderStatus(
  orderId: number,
  manager: EntityManager,
): Promise<any | null> {
  const prodRepo = getSafeRepo(manager, 'ProductionOrder');
  if (!prodRepo || typeof prodRepo.findOne !== 'function' || typeof prodRepo.save !== 'function') {
    return null;
  }

  const order = await prodRepo.findOne({ where: { id: orderId } });
  if (!order) return null;

  if (
    TERMINAL_ORDER_STATUSES.has(order.status) ||
    order.completed_at != null ||
    order.completion_stock_history_id != null ||
    order.completion_receipt_id != null
  ) {
    return order;
  }

  const [issued, consumed, receivedQty] = await Promise.all([
    hasConfirmedDirectIssue(order, manager),
    hasRecordedConsumption(order, manager),
    getReceivedQuantity(order, manager),
  ]);

  let targetStatus = order.status || 'PLANNED';
  let changed = false;

  // Xác nhận PXK gắn lệnh, ghi nhận tiêu hao hoặc đã nhập TP → IN_PROGRESS; hoàn tất vẫn qua finishProduction.
  if (order.status === 'PLANNED' && (issued || receivedQty > 0 || consumed)) {
    targetStatus = 'IN_PROGRESS';
  }
  if (targetStatus !== order.status) {
    order.status = targetStatus;
    changed = true;
  }

  if (changed) {
    return prodRepo.save(order);
  }
  return order;
}

/**
 * Tìm lệnh sản xuất theo mã lệnh (reference_code từ StockHistory/adjustStock) và tính lại trạng thái.
 */
export async function recalculateProductionOrderStatusByCode(
  orderCode: string | null | undefined,
  manager: EntityManager,
): Promise<any | null> {
  const code = typeof orderCode === 'string' ? orderCode.trim() : '';
  if (!code || code === 'MANUAL') return null;

  const prodRepo = getSafeRepo(manager, 'ProductionOrder');
  if (!prodRepo || typeof prodRepo.findOne !== 'function') return null;

  const order = await prodRepo.findOne({ where: { code } });
  if (!order || order.code !== code || !order.id) return null;

  return recalculateProductionOrderStatus(order.id, manager);
}
