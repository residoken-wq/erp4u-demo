import { GoodsIssue, GoodsIssueStatus, GoodsIssueType } from '../../../inventory/entities/goods-issue.entity';
import { GoodsReceipt, GoodsReceiptStatus } from '../../../inventory/entities/goods-receipt.entity';
import { Transaction } from '../../../finance/transaction.entity';
import { PfoDemandService } from '../../../planning/pfo-demand.service';
import { PfoExecutionService } from '../../../planning/pfo-execution.service';
import { PfoSourcingService } from '../../../planning/pfo-sourcing.service';
import { PfoMilestone, PfoMilestoneType } from '../../../planning/pfo-milestone.entity';
import { PfoQcRecord, QcResult, QcStage } from '../../../planning/pfo-qc-record.entity';
import { ProductionFulfillmentOrder } from '../../../planning/pfo.entity';
import { ProductionOrder } from '../../../production/entities/production-order.entity';
import { ProductionService } from '../../../production/production.service';
import { POStatus, POType, PurchaseOrder } from '../../../purchasing/entities/purchase-order.entity';
import { PurchasingService } from '../../../purchasing/purchasing.service';
import { isExportedDeliveryStatus } from '../../../sales/delivery-status';
import { SalesDelivery } from '../../../sales/sales-delivery.entity';
import { SalesOrder } from '../../../sales/sales-order.entity';
import { DEMO_WAREHOUSE, ensureFixtures, UNIT_PRICE } from './fixtures';
import { Scenario } from './index';
import { dateOffset, SalesScenarioContext, storedOrderDate } from './sales';
import {
  ensureSupplyFixtures, MATERIAL_WAREHOUSE, productionSku, SEMI_FINISHED_WAREHOUSE, WAREHOUSE_ACTOR,
} from './supply-fixtures';

export interface SupplyScenarioContext extends SalesScenarioContext {
  demand: PfoDemandService;
  execution: PfoExecutionService;
  sourcing: PfoSourcingService;
  production: ProductionService;
  purchasing: PurchasingService;
}

export async function accountingDate(ctx: SupplyScenarioContext, daysAgo: number) {
  const desired = dateOffset(ctx.now, -daysAgo);
  return (await ctx.manager.transaction(tx => ctx.finance.resolveAccountingDate(desired, tx)))?.date ?? desired;
}

async function ensureQc(ctx: SupplyScenarioContext, pfoId: number, stage: QcStage,
  note: string, inspectorId: number, quantity: number, milestoneId?: number) {
  if (await ctx.manager.getRepository(PfoQcRecord).existsBy({
    pfo_id: pfoId, qc_stage: stage, inspector_note: note, result: QcResult.PASS,
  })) return;
  await ctx.execution.submitQcRecord(pfoId, {
    stage, result: QcResult.PASS, inspected: quantity, passed: quantity, rejected: 0,
    inspector_note: note, milestone_id: milestoneId,
  }, inspectorId);
}

export async function receivePurchase(ctx: SupplyScenarioContext, poId: number, note: string,
  productOrMaterial: { product_id: number } | { material_id: number }, quantity: number,
  date: string, warehouse: string) {
  const po = await ctx.manager.getRepository(PurchaseOrder).findOneOrFail({
    where: { id: poId }, relations: ['items'],
  });
  const items = po.items.filter(item => 'product_id' in productOrMaterial
    ? item.product_id === productOrMaterial.product_id
    : item.material_id === productOrMaterial.material_id);
  if (items.length !== 1) throw new Error(`Không tìm được dòng duy nhất cho ${po.po_code}.`);
  const receipt = await ctx.manager.getRepository(GoodsReceipt).findOneBy({ po_id: po.id, note })
    ?? await ctx.purchasing.createGoodsReceiptDraft(po.id, {
      note, items: [{ po_item_id: items[0].id, quantity }],
    });
  if (receipt.status !== GoodsReceiptStatus.COMPLETED) {
    await ctx.inventory.confirmReceipt(receipt.id, { actual_receive_date: date }, warehouse, WAREHOUSE_ACTOR);
  }
  return receipt.id;
}

async function runManufacturing(ctx: SupplyScenarioContext, code: 'S03' | 'S04') {
  const { manager, sales, inventory, demand, sourcing, production, purchasing } = ctx;
  const internal = code === 'S03';
  const quantity = internal ? 4 : 3;
  const marker = `DEMO-${code}`;
  const orderCode = `${marker}-SO`;
  const orders = manager.getRepository(SalesOrder);
  const deliveries = manager.getRepository(SalesDelivery);
  let order = await orders.findOneBy({ order_code: orderCode });
  const existingDelivery = await deliveries.findOneBy({ code: `${marker}-GH` });
  if ((order && order.note !== marker) ||
      (existingDelivery && (existingDelivery.order_id !== order?.id || existingDelivery.note !== marker))) {
    throw new Error(`Mã chứng từ ${marker} đã được sử dụng.`);
  }
  if (existingDelivery && isExportedDeliveryStatus(existingDelivery.status)) return 'skipped' as const;

  const { customers, salesActor } = await ensureFixtures(ctx);
  const { material, product, supplier, process } = await ensureSupplyFixtures(ctx, code);
  const customer = customers.get(internal ? 3 : 4)!;
  const date = order ? storedOrderDate(order.order_date) : await accountingDate(ctx, internal ? 25 : 20);
  order ??= await sales.createOrder({
    order_code: orderCode, note: marker, order_date: date,
    customer_id: customer.id, customer_name: customer.name, require_invoice: false,
    items: [{ sku: productionSku(code), quantity, unit_price: UNIT_PRICE }],
    user_id: salesActor.id, username: salesActor.username,
  });
  await sales.confirmOrder(order.id, salesActor);
  const pfoRepo = manager.getRepository(ProductionFulfillmentOrder);
  const pfoCode = `${marker}-PFO`;
  const pfo = await pfoRepo.findOneBy({ code: pfoCode }) ?? await demand.generatePfo({
    orderCode, code: pfoCode, start_date: date, end_date: date,
  });
  if (pfo.sales_order_id !== order.id) throw new Error(`Mã ${pfoCode} đã được sử dụng.`);

  const milestoneKey = { pfo_id: pfo.id, milestone_type: PfoMilestoneType.SEWING };
  const milestone = await manager.getRepository(PfoMilestone).findOneBy(milestoneKey)
    ?? (await sourcing.updateProcessRouting(pfo.id, [{
      ...milestoneKey, step_name: process!.name, product_id: product!.id, product_name: product!.name,
      planned_quantity: quantity, vendor_id: supplier?.id, vendor_name: supplier?.name,
      unit_price: internal ? 0 : 30_000,
    }])).milestones[0];

  if (internal) {
    const productionCode = `${marker}-LSX`;
    const productionOrder = await manager.getRepository(ProductionOrder).findOneBy({ code: productionCode })
      ?? await production.createOrder({
        code: productionCode, product_id: product!.id, pfo_id: pfo.id,
        quantity, start_date: date, due_date: date,
      });
    if (productionOrder.pfo_id !== pfo.id || productionOrder.product_id !== product!.id) {
      throw new Error(`Mã ${productionCode} đã được sử dụng.`);
    }
    if (productionOrder.status !== 'COMPLETED') {
      const actor = { id: salesActor.id, name: salesActor.full_name };
      if (productionOrder.status === 'PLANNED') await production.startProduction(productionOrder.id, actor);
      await ensureQc(ctx, pfo.id, QcStage.MATERIAL_FIRST_ARTICLE, marker, salesActor.id, 1);
      const fullOrder = await production.getOrderById(productionOrder.id);
      const steps = fullOrder.work_orders.flatMap(workOrder => workOrder.steps);
      if (steps.length !== 1) throw new Error(`Thiếu công đoạn Test cho ${productionCode}.`);
      const [step] = steps;
      if (step.status === 'PENDING') await production.updateStepStatus(step.id, 'IN_PROGRESS');
      await ensureQc(ctx, pfo.id, QcStage.IN_PROCESS, marker, salesActor.id, quantity, milestone.id);
      if (step.status !== 'COMPLETED') await production.updateStepStatus(step.id, 'COMPLETED');
      const issue = await manager.getRepository(GoodsIssue).findOneOrFail({
        where: { production_order_id: productionOrder.id, status: GoodsIssueStatus.CONFIRMED },
        relations: ['items'],
      });
      const issued = issue.items.find(item => item.material_id === material.id);
      if (!issued) throw new Error(`Thiếu dòng xuất NPL cho ${productionCode}.`);
      await production.recordConsumption(productionOrder.id, {
        idempotency_key: `${marker}-CONSUMPTION`,
        items: [{ goods_issue_item_id: issued.id, quantity: Number(issued.quantity) }],
      }, actor);
      await production.finishProduction(productionOrder.id, {
        idempotency_key: `${marker}-FINISH`, received_quantity: quantity, warehouse_code: DEMO_WAREHOUSE,
      }, actor);
    }
  } else {
    const poRepo = manager.getRepository(PurchaseOrder);
    const poKey = { pfo_id: pfo.id, supplier_id: supplier!.id, type: POType.OUTSOURCING };
    const findPo = () => poRepo.findOneBy(poKey);
    let po = await findPo();
    if (!po) {
      await sourcing.generatePos(pfo.id);
      po = await findPo();
    }
    if (!po) throw new Error(`Thiếu PO gia công cho ${pfoCode}.`);
    if (po.status === POStatus.DRAFT) {
      await purchasing.updatePO(po.id, { note: marker });
      await purchasing.transitionPO(po.id, POStatus.CONFIRMED);
    }
    const issueCode = `${marker}-PXK`;
    const issue = await manager.getRepository(GoodsIssue).findOneBy({ code: issueCode })
      ?? await inventory.createGoodsIssue({
        code: issueCode, note: marker, pfo_id: pfo.id, po_id: po.id, supplier_id: supplier!.id,
        client_request_id: `seed-${issueCode}`,
        type: GoodsIssueType.OUTSOURCING, issue_date: date,
        items: [{ material_id: material.id, quantity: quantity * 2 }],
      });
    if (!issue || issue.po_id !== po.id || issue.note !== marker) {
      throw new Error(`Mã phiếu xuất ${issueCode} không khớp PO gia công.`);
    }
    if (issue.status === GoodsIssueStatus.DRAFT) await inventory.confirmGoodsIssue(issue.id, WAREHOUSE_ACTOR);
    if (issue.status !== GoodsIssueStatus.DELIVERED) await inventory.markGoodsIssueDelivered(issue.id);
    await receivePurchase(ctx, po.id, `${marker}-PNK`, { product_id: product!.id }, quantity, date, SEMI_FINISHED_WAREHOUSE);
    await ensureQc(ctx, pfo.id, QcStage.FINAL_INCOMING, marker, salesActor.id, quantity);
  }

  const delivery = existingDelivery ?? await sales.createDelivery(order.id, {
    code: `${marker}-GH`, note: marker, date, shipping_provider: 'OTHER',
    items: [{ sku: productionSku(code), quantity }],
  });
  await inventory.confirmStockExport(delivery.id,
    internal ? DEMO_WAREHOUSE : SEMI_FINISHED_WAREHOUSE, WAREHOUSE_ACTOR);
  return 'created' as const;
}

async function runMaterialPurchase(ctx: SupplyScenarioContext) {
  const { manager, purchasing, finance } = ctx;
  const marker = 'DEMO-S05';
  const poCode = `${marker}-PO`;
  const poRepo = manager.getRepository(PurchaseOrder);
  const paymentKey = { reference_type: 'PURCHASE', reference_code: poCode, description: `${marker} Phiếu chi Test` };
  let po = await poRepo.findOneBy({ po_code: poCode });
  const payment = await manager.getRepository(Transaction).findOneBy(paymentKey);
  if ((po && po.note !== marker) || (payment && (!po || payment.status !== 'COMPLETED'))) {
    throw new Error(`Chứng từ ${marker} cần được kiểm tra trước khi chạy lại.`);
  }
  if (po?.status === POStatus.COMPLETED && payment) return 'skipped' as const;

  const { accountId } = await ensureFixtures(ctx);
  const { material, supplier } = await ensureSupplyFixtures(ctx, 'S05');
  const date = await accountingDate(ctx, 15);
  po ??= await purchasing.createPO({
    po_code: poCode, supplier_id: supplier!.id, note: marker,
    items: [{ material_id: material.id, description: material.name, quantity: 10, unit_price: 15_000 }],
  });
  if (po.status === POStatus.DRAFT) {
    po = await purchasing.transitionPO(po.id, POStatus.CONFIRMED);
  }
  if (po.status === POStatus.CONFIRMED) await purchasing.transitionPO(po.id, POStatus.ORDERED);

  for (const [index, quantity] of [4, 6].entries()) {
    await receivePurchase(ctx, po.id, `${marker}-PNK-${index + 1}`, { material_id: material.id },
      quantity, date, MATERIAL_WAREHOUSE);
  }
  const received = await poRepo.findOneByOrFail({ id: po.id });
  if (![POStatus.DELIVERED, POStatus.COMPLETED].includes(received.status)) {
    throw new Error(`Kho chưa xác nhận nhận đủ ${poCode}.`);
  }
  if (!payment) {
    await finance.createPOPayment({
      client_request_id: `demo-po-payment-${po.id}`,
      poCode, note: paymentKey.description, date, amount: Number(received.total_amount),
      cash_account_id: accountId, supplier_id: supplier!.id, partnerName: supplier!.name,
    });
  }
  if (received.status !== POStatus.COMPLETED) {
    await purchasing.transitionPO(po.id, POStatus.COMPLETED);
  }
  return 'created' as const;
}

export const supplyScenarios: readonly Scenario<SupplyScenarioContext>[] = [
  { code: 'S03', title: 'Sản xuất nội bộ, QC, nhập thành phẩm và giao hàng', run: ctx => runManufacturing(ctx, 'S03') },
  { code: 'S04', title: 'Gia công ngoài, nhận bán thành phẩm, QC và giao hàng', run: ctx => runManufacturing(ctx, 'S04') },
  { code: 'S05', title: 'Mua nguyên phụ liệu, nhận hai đợt và chi nhà cung cấp', run: runMaterialPurchase },
];
