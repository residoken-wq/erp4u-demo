import { EntityManager, Repository } from 'typeorm';
import { Promotion } from './promotion.entity';
import { SalesOrderItem } from './sales-order-item.entity';
import { SalesOrder } from './sales-order.entity';
import { SalesReturnItem } from './sales-return-item.entity';
import { SalesReturn } from './sales-return.entity';

/**
 * Hoàn 1 lượt dùng khuyến mãi của đơn (idempotent qua cờ `promotion_usage_released`
 * trong `contract_variables`). Chỉ sửa `order.contract_variables` trong bộ nhớ —
 * caller tự lưu nếu đơn không bị xoá.
 */
export async function releasePromotionUsage(
  order: SalesOrder,
  manager: EntityManager | undefined,
  fallbackPromoRepo?: Repository<Promotion>,
): Promise<boolean> {
  const rawVars = order?.contract_variables;
  const vars = rawVars && typeof rawVars === 'object' && !Array.isArray(rawVars) ? rawVars : null;
  if (!vars || vars.promotion_usage_released) return false;

  const promotionId = Number(vars.promotion_id);
  if (!Number.isInteger(promotionId) || promotionId <= 0) return false;

  const promoRepo = manager?.getRepository
    ? (manager.getRepository(Promotion) ?? fallbackPromoRepo)
    : fallbackPromoRepo;
  if (!promoRepo) return false;

  await promoRepo
    .createQueryBuilder()
    .update(Promotion)
    .set({ used_count: () => 'GREATEST(used_count - 1, 0)' })
    .where('id = :id', { id: promotionId })
    .execute();

  order.contract_variables = {
    ...vars,
    promotion_usage_released: true,
    promotion_usage_released_at: new Date().toISOString(),
  };
  return true;
}

/** Hoàn lượt và lưu cờ ngay (dùng trước khi xoá dòng, để retry không trừ lần 2). */
export async function releasePromotionUsageAndPersist(
  order: SalesOrder,
  manager: EntityManager,
  fallbackPromoRepo?: Repository<Promotion>,
): Promise<boolean> {
  const released = await releasePromotionUsage(order, manager, fallbackPromoRepo);
  if (released) {
    await manager.getRepository(SalesOrder).update(
      { id: order.id },
      { contract_variables: order.contract_variables },
    );
  }
  return released;
}

/**
 * Gọi sau khi phiếu trả chuyển RECEIVED (order đã khoá FOR UPDATE):
 * nếu tổng SL đã nhập lại của mọi phiếu trả RECEIVED/COMPLETED >= tổng SL bán → hoàn lượt.
 */
export async function releasePromotionUsageIfFullyReturned(
  order: SalesOrder,
  manager: EntityManager,
): Promise<boolean> {
  const vars = order?.contract_variables;
  if (!vars || typeof vars !== 'object' || Array.isArray(vars)) return false;
  if (!vars.promotion_id || vars.promotion_usage_released) return false;

  const soldRows = await manager.getRepository(SalesOrderItem).find({ where: { order_id: order.id } });
  const sold = soldRows.reduce((s, r) => s + Number(r.quantity || 0), 0);
  if (sold <= 0) return false;

  const returns = await manager.getRepository(SalesReturn).find({ where: { sales_order_id: order.id } });
  const doneIds = returns
    .filter((r) => r.status === 'RECEIVED' || r.status === 'COMPLETED')
    .map((r) => r.id);
  if (doneIds.length === 0) return false;

  const itemRepo = manager.getRepository(SalesReturnItem);
  let returned = 0;
  for (const id of doneIds) {
    const rows = await itemRepo.find({ where: { sales_return_id: id } });
    returned += rows.reduce((s, r) => s + Number(r.received_quantity || 0), 0);
  }
  if (returned < sold) return false;

  return releasePromotionUsageAndPersist(order, manager);
}
