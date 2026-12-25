import { EntityManager } from 'typeorm';
import { ProductionBomLine } from '../utils/production-bom';
import { loadParts } from './load-parts';
import { snapshot } from './snapshot';

/** BOM hiện hành của sản phẩm, rút gọn thành dòng chốt trên lệnh sản xuất. */
export async function snapshotOrderBom(manager: EntityManager, productId: number): Promise<ProductionBomLine[]> {
  const boms = await manager.getRepository<ProductionBomLine & { product_id: number }>('BOM')
    .find({ where: { product_id: productId }, relations: ['material'] });
  return (boms || []).filter((bom) => bom.material_id != null).map((bom) => ({
    material_id: Number(bom.material_id),
    quantity: Number(bom.quantity),
    waste_percent: Number(bom.waste_percent || 0),
    ...(bom.material && {
      material: { code: bom.material.code, name: bom.material.name, unit: bom.material.unit },
    }),
  }));
}

/**
 * Chốt BOM + định mức (standard_cost_snapshot) trên lệnh sản xuất. Dùng chung cho MỌI đường PLANNED → IN_PROGRESS
 * (bấm Bắt đầu và tự chuyển khi nhập TP/tiêu hao). Idempotent; gọi trong transaction đang khoá lệnh.
 * Không ghi DB: người gọi chịu trách nhiệm save(order).
 */
export async function freezeStandardCost(
  order: any,
  manager: EntityManager,
  plan?: { id: number; updated_at?: Date | null } | null,
): Promise<boolean> {
  let changed = false;
  if (order.bom_snapshot == null) {
    order.bom_snapshot = await snapshotOrderBom(manager, order.product_id);
    changed = true;
  }
  if (order.standard_cost_snapshot == null) {
    const parts = await loadParts(manager, [order.product_id], order.bom_snapshot);
    order.standard_cost_snapshot = {
      ...snapshot('ORDER_BOM_SNAPSHOT', new Date(), order.product_id, Number(order.quantity),
        0, null, parts.get(order.product_id)!),
      plan: plan ? { pfo_id: plan.id, updated_at: plan.updated_at?.toISOString() ?? null } : null,
    };
    changed = true;
  }
  return changed;
}
