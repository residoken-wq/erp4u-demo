import { GoodsReceipt } from '../../../inventory/entities/goods-receipt.entity';
import { PurchaseReturn } from '../../../inventory/entities/purchase-return.entity';
import { PurchaseReturnsService } from '../../../inventory/purchase-returns.service';
import { POStatus, PurchaseOrder } from '../../../purchasing/entities/purchase-order.entity';
import { SalesOrder } from '../../../sales/sales-order.entity';
import { SalesReturn } from '../../../sales/sales-return.entity';
import { SalesReturnService } from '../../../sales/sales-return.service';
import { GroupPermission } from '../../../users/entities/group-permission.entity';
import { UserGroup } from '../../../users/entities/user-group.entity';
import { User } from '../../../users/entities/user.entity';
import { DEMO_WAREHOUSE, ensureFixtures, UNIT_PRICE } from './fixtures';
import { Scenario } from './index';
import { returnSaleScenario } from './sales';
import { accountingDate, receivePurchase, SupplyScenarioContext } from './supply';
import { ensureSupplyFixtures, MATERIAL_WAREHOUSE, WAREHOUSE_ACTOR } from './supply-fixtures';

export interface ReturnScenarioContext extends SupplyScenarioContext {
  salesReturns: SalesReturnService;
  purchaseReturns: PurchaseReturnsService;
}

async function ensureReturnActor(ctx: ReturnScenarioContext) {
  return ctx.manager.transaction(async tx => {
    const groups = tx.getRepository(UserGroup);
    const name = 'DEMO-S06 Test';
    const group = await groups.findOneBy({ name }) ?? await groups.save({ name });
    const users = tx.getRepository(User);
    const username = 'demo-scenarios-returns-test';
    if (await users.existsBy({ group_id: group.id, is_active: true })) {
      throw new Error('Nhóm thao tác DEMO-S06 có tài khoản đang hoạt động.');
    }
    const actor = await users.findOneBy({ username }) ?? await users.save({
      username, full_name: 'Nhân viên Xử lý trả hàng Test',
      group_id: group.id, password: '!disabled', is_active: false,
    });
    if (actor.is_active || actor.group_id !== group.id) {
      throw new Error('Tài khoản thao tác DEMO-S06 chưa được cấu hình đúng.');
    }

    const permissions = tx.getRepository(GroupPermission);
    for (const module_code of ['SALES_RETURN_APPROVE', 'INVENTORY', 'FINANCE']) {
      const key = { group_id: group.id, module_code };
      const permission = await permissions.findOneBy(key);
      if (!permission?.can_update) await permissions.save({ ...key, ...permission, can_update: true });
    }
    return actor;
  });
}

async function runSalesReturn(ctx: ReturnScenarioContext) {
  const { manager, salesReturns } = ctx;
  const marker = 'DEMO-S06';
  const request_key = `${marker}-RETURN`;
  const order_code = `${marker}-SO`;
  let returned = await manager.getRepository(SalesReturn).findOneBy({ request_key });
  if (returned && (returned.order_code !== order_code || returned.note !== marker)) {
    throw new Error(`Phiếu trả ${request_key} đã được sử dụng.`);
  }
  if (returned?.status === 'COMPLETED') return 'skipped' as const;
  if (returned?.status === 'CANCELLED') throw new Error(`Phiếu trả ${request_key} đã hủy.`);

  await returnSaleScenario.run(ctx);
  const order = await manager.getRepository(SalesOrder).findOneByOrFail({ order_code, note: marker });
  const { salesActor } = await ensureFixtures(ctx);
  if (!returned) {
    const source = await salesReturns.getReturnableForOrder(order.id);
    const group = source.issue_groups.find(item => item.returnable_sold_quantity >= 1);
    if (!source.eligible || !group) throw new Error(`Không có dòng xuất có thể trả cho ${order_code}.`);
    returned = await salesReturns.createDraft(order.id, {
      request_key, reason: 'Khách Test trả một sản phẩm nguyên vẹn', note: marker,
      items: [{ issue_group_key: group.issue_group_key, requested_quantity: 1,
        quality_status: 'GOOD', target_warehouse_code: DEMO_WAREHOUSE }],
    }, salesActor);
  }
  const actor = await ensureReturnActor(ctx);
  if (returned.status === 'DRAFT') {
    returned = await salesReturns.submitReturn(order.id, returned.id, salesActor);
  }
  if (returned.status === 'PENDING_APPROVAL') {
    returned = await salesReturns.approveReturn(order.id, returned.id, {}, actor);
  }
  if (returned.status === 'APPROVED') {
    returned = await salesReturns.receiveReturn(returned.id, { receive_request_key: `${marker}-RECEIVE` }, actor);
  }
  await salesReturns.settleReturn(returned.id, {
    settlement_type: 'CREDIT', amount: UNIT_PRICE, customer_agreed: true, note: marker, request_key: `${marker}-CREDIT`,
  }, actor);
  const settled = await manager.getRepository(SalesReturn).findOneByOrFail({ id: returned.id });
  if (settled.status !== 'COMPLETED') throw new Error(`Phiếu trả ${request_key} chưa hoàn tất.`);
  return 'created' as const;
}

async function runPurchaseReturn(ctx: ReturnScenarioContext) {
  const { manager, purchasing, purchaseReturns } = ctx;
  const marker = 'DEMO-S07';
  const po_code = `${marker}-PO`;
  const request_key = `${marker}-RETURN`;
  const unitPrice = 15_000;
  const poRepo = manager.getRepository(PurchaseOrder);
  let po = await poRepo.findOne({ where: { po_code }, relations: ['items'] });
  let returned = await manager.getRepository(PurchaseReturn).findOneBy({ request_key });
  if ((po && po.note !== marker) || (returned && (returned.po_id !== po?.id || returned.note !== marker))) {
    throw new Error(`Chứng từ ${marker} đã được sử dụng.`);
  }
  if (returned?.status === 'COMPLETED') return 'skipped' as const;
  if (returned?.status === 'CANCELLED' || po?.status === POStatus.CANCELLED) {
    throw new Error(`Chứng từ ${marker} đã hủy.`);
  }

  const { material, supplier } = await ensureSupplyFixtures(ctx, 'S07');
  const date = await accountingDate(ctx, 10);
  po ??= await purchasing.createPO({
    po_code, supplier_id: supplier!.id, note: marker,
    items: [{ material_id: material.id, description: material.name, quantity: 10, unit_price: unitPrice }],
  });
  if (po.status === POStatus.DRAFT) {
    po = await purchasing.updatePO(po.id, { status: POStatus.CONFIRMED });
  }
  if (po.status === POStatus.CONFIRMED) await purchasing.updatePO(po.id, { status: POStatus.ORDERED });

  const receiptId = await receivePurchase(ctx, po, `${marker}-PNK`, { material_id: material.id },
    10, date, MATERIAL_WAREHOUSE);
  const receipt = await manager.getRepository(GoodsReceipt).findOneOrFail({
    where: { id: receiptId }, relations: ['items'],
  });
  const [item] = receipt.items;
  if (receipt.items.length !== 1 || item.material_id !== material.id || Number(item.quantity) !== 10) {
    throw new Error(`Phiếu nhập ${marker} chưa có đủ 10 đơn vị NPL Test.`);
  }
  const warehouse = { username: WAREHOUSE_ACTOR };
  returned ??= await purchaseReturns.createDraft({
    return_type: 'VENDOR_RETURN', request_key, po_id: po.id, goods_receipt_id: receipt.id,
    reason: 'Hai đơn vị NPL Test bị lỗi', note: marker, return_date: date,
    settlement_method: 'DEBT_OFFSET', warehouse_code: MATERIAL_WAREHOUSE,
    items: [{ goods_receipt_item_id: item.id, po_item_id: item.po_item_id, quantity: 2 }],
  }, { username: 'Nhân viên Mua hàng Test' });
  if (returned.status === 'DRAFT') {
    returned = await purchaseReturns.submitReturn(returned.id, { username: 'Nhân viên Mua hàng Test' });
  }
  if (returned.status === 'PENDING_STOCK') {
    returned = await purchaseReturns.confirmStock(returned.id, {
      confirm_request_key: `${marker}-EXPORT`, return_date: date,
    }, warehouse);
  }
  const summary = await purchaseReturns.getSettlementSummary(returned.id);
  await purchaseReturns.settleReturn(returned.id, {
    date, request_key: `${marker}-OFFSET`, note: marker,
    document_prices: summary.reconciliation_items.map(line => ({
      item_id: line.id, unit_price: unitPrice, vat_rate: 0, document: po.po_code,
    })),
  }, { username: 'Nhân viên Kế toán Test' });
  return 'created' as const;
}

export const returnScenarios: readonly Scenario<ReturnScenarioContext>[] = [
  { code: 'S06', title: 'Khách trả một phần, nhập hoàn và ghi có', run: runSalesReturn },
  { code: 'S07', title: 'Xuất trả nguyên phụ liệu lỗi và cấn trừ nhà cung cấp', run: runPurchaseReturn },
];
