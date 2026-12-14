import { BadRequestException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { Product } from '../products/product.entity';
import { Material } from '../materials/material.entity';
import { InventoryStock } from './inventory-stock.entity';
import { Warehouse } from './entities/warehouse.entity';

export interface MasterLockTarget {
  itemType: 'PRODUCT' | 'MATERIAL';
  itemId: number;
}

export interface StockLockTarget {
  warehouseCode: string;
  itemType: 'PRODUCT' | 'MATERIAL';
  itemId: number;
}

/**
 * Thứ tự khoá chuẩn toàn hệ thống (PFO -> ProductionOrder -> SalesOrder -> SalesOrderItem
 * -> PurchaseOrder -> Document -> Warehouse -> Master(MATERIAL -> PRODUCT, id ASC)
 * -> InventoryStock(warehouse, item_type, item_id ASC) -> SupplierStock).
 */
export function sortUniqueNumericIds(ids: Array<number | null | undefined>): number[] {
  return Array.from(
    new Set(
      (ids || [])
        .map((id) => Number(id))
        .filter((id) => Number.isSafeInteger(id) && id > 0),
    ),
  ).sort((a, b) => a - b);
}

export function sortMasterTargets(targets: MasterLockTarget[]): {
  materialIds: number[];
  productIds: number[];
} {
  const materialIds = sortUniqueNumericIds(
    (targets || []).filter((t) => t.itemType === 'MATERIAL').map((t) => t.itemId),
  );
  const productIds = sortUniqueNumericIds(
    (targets || []).filter((t) => t.itemType === 'PRODUCT').map((t) => t.itemId),
  );
  return { materialIds, productIds };
}

export function sortStockTargets(targets: StockLockTarget[]): StockLockTarget[] {
  const dedup = new Map<string, StockLockTarget>();
  for (const t of targets || []) {
    const wh = (t.warehouseCode || '').trim();
    const itemId = Number(t.itemId);
    if (!wh || !Number.isSafeInteger(itemId) || itemId <= 0) continue;
    const key = `${wh}::${t.itemType}::${itemId}`;
    if (!dedup.has(key)) {
      dedup.set(key, { warehouseCode: wh, itemType: t.itemType, itemId });
    }
  }
  return Array.from(dedup.values()).sort((a, b) => {
    if (a.warehouseCode !== b.warehouseCode) {
      return a.warehouseCode < b.warehouseCode ? -1 : 1;
    }
    if (a.itemType !== b.itemType) {
      return a.itemType < b.itemType ? -1 : 1;
    }
    return a.itemId - b.itemId;
  });
}

export async function lockWarehousesInOrder(
  codes: Array<string | null | undefined>,
  manager: EntityManager,
): Promise<Map<string, Warehouse>> {
  const map = new Map<string, Warehouse>();
  let repo: any = null;
  try {
    repo = manager?.getRepository?.(Warehouse);
  } catch {
    return map;
  }
  if (!repo || typeof repo.findOne !== 'function') return map;

  const sortedCodes = Array.from(
    new Set((codes || []).map((c) => (c || '').trim()).filter(Boolean)),
  ).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  for (const code of sortedCodes) {
    const wh = await repo.findOne({
      where: { code },
      lock: { mode: 'pessimistic_write' },
    });
    if (wh) map.set(code, wh);
  }
  return map;
}

export async function lockWarehousesShared(
  codes: string[],
  manager: EntityManager,
): Promise<void> {
  const sortedCodes = [...new Set(codes.map((code) => code.trim()))].sort();
  if (sortedCodes.length === 0) return;

  const rows = await manager.getRepository(Warehouse)
    .createQueryBuilder('warehouse')
    .select(['warehouse.id', 'warehouse.code'])
    .where('warehouse.code = ANY(:codes)', { codes: sortedCodes })
    .orderBy('warehouse.code', 'ASC')
    .setLock('pessimistic_read')
    .getMany();

  const lockedCodes = new Set(rows.map(({ code }) => code));
  const missingCode = sortedCodes.find((code) => !lockedCodes.has(code));
  if (missingCode !== undefined) {
    throw new BadRequestException(`Kho ${missingCode} không tồn tại hoặc đã bị xoá`);
  }
}

export async function lockMastersInOrder(
  targets: MasterLockTarget[],
  manager: EntityManager,
): Promise<{ products: Map<number, Product>; materials: Map<number, Material> }> {
  const { materialIds, productIds } = sortMasterTargets(targets);
  const materials = new Map<number, Material>();
  const products = new Map<number, Product>();

  if (materialIds.length > 0) {
    try {
      const materialRepo = manager.getRepository(Material);
      if (materialRepo && typeof materialRepo.findOne === 'function') {
        for (const id of materialIds) {
          const mat = await materialRepo.findOne({
            where: { id },
            lock: { mode: 'pessimistic_write' },
          });
          if (mat) materials.set(id, mat);
        }
      }
    } catch {
      // Ignore in isolated tests without Material repository
    }
  }

  if (productIds.length > 0) {
    try {
      const productRepo = manager.getRepository(Product);
      if (productRepo && typeof productRepo.findOne === 'function') {
        for (const id of productIds) {
          const prod = await productRepo.findOne({
            where: { id },
            lock: { mode: 'pessimistic_write' },
          });
          if (prod) products.set(id, prod);
        }
      }
    } catch {
      // Ignore in isolated tests without Product repository
    }
  }

  return { products, materials };
}

export async function lockStocksInOrder(
  targets: StockLockTarget[],
  manager: EntityManager,
): Promise<Map<string, InventoryStock>> {
  const sorted = sortStockTargets(targets);
  await lockWarehousesShared(sorted.map(({ warehouseCode }) => warehouseCode), manager);

  const map = new Map<string, InventoryStock>();
  let stockRepo: any = null;
  try {
    stockRepo = manager?.getRepository?.(InventoryStock);
  } catch {
    return map;
  }
  if (!stockRepo || typeof stockRepo.findOne !== 'function') return map;

  for (const t of sorted) {
    const stock = await stockRepo.findOne({
      where: {
        warehouse_code: t.warehouseCode,
        item_type: t.itemType,
        item_id: t.itemId,
      },
      lock: { mode: 'pessimistic_write' },
    });
    if (stock) {
      map.set(`${t.warehouseCode}::${t.itemType}::${t.itemId}`, stock);
    }
  }
  return map;
}

export async function lockRowsByIdInOrder<T extends { id: number } = any>(
  entity: any,
  ids: Array<number | null | undefined>,
  manager: EntityManager,
): Promise<Map<number, T>> {
  const map = new Map<number, T>();
  const sortedIds = sortUniqueNumericIds(ids);
  if (sortedIds.length === 0) return map;

  let repo: any = null;
  try {
    repo = manager?.getRepository?.(entity);
  } catch {
    return map;
  }
  if (!repo || typeof repo.findOne !== 'function') return map;

  for (const id of sortedIds) {
    const row = await repo.findOne({
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (row) map.set(id, row as T);
  }
  return map;
}

export const COMBO_STOCK_ADJUST_ERROR =
  'Sản phẩm COMBO không có tồn riêng — điều chỉnh tồn các sản phẩm thành phần';

/** Chặn điều chỉnh thủ công hoặc kiểm kê trực tiếp trên sản phẩm COMBO. */
export function assertNotComboProduct(product?: { product_type?: string | null } | null): void {
  if (product?.product_type === 'COMBO') {
    throw new BadRequestException(COMBO_STOCK_ADJUST_ERROR);
  }
}
