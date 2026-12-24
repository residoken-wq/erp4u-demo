import { Customer, CustomerType } from '../../../customers/customer.entity';
import { CashAccount } from '../../../finance/entities/cash-account.entity';
import { Transaction } from '../../../finance/transaction.entity';
import { StockHistory } from '../../../inventory/stock-history.entity';
import { Material } from '../../../materials/material.entity';
import { ProductionFulfillmentOrder } from '../../../planning/pfo.entity';
import { PfoMilestone, PfoMilestoneType } from '../../../planning/pfo-milestone.entity';
import { Product } from '../../../products/product.entity';
import { POStatus, POType, PurchaseOrder } from '../../../purchasing/entities/purchase-order.entity';
import { SalesOrder } from '../../../sales/sales-order.entity';
import { Supplier, SupplierType } from '../../../suppliers/supplier.entity';
import { DEMO_WAREHOUSE, ensureFixtures, UNIT_PRICE } from './fixtures';
import type { Scenario } from './index';
import { dateOffset } from './sales';
import type { ShowcaseScenarioContext } from './showcase';
import type { SupplyScenarioContext } from './supply';
import { receivePurchase, accountingDate } from './supply';
import { ensureSupplyFixtures, MATERIAL_WAREHOUSE, productionSku, WAREHOUSE_ACTOR } from './supply-fixtures';

/**
 * Dữ liệu demo S12: bổ sung dữ liệu cho video SAL-016, internal-sales, FIN-013, INV-015,
 * sales-payment-request-guide. Toàn bộ là dữ liệu giả (@example.com, mã DEMO-S12-*), idempotent theo mã tự nhiên.
 * Gói AI và nháp AI nằm ở S13.
 */
type S12Context = ShowcaseScenarioContext & SupplyScenarioContext;
export const marker = 'DEMO-S12';

export const S12_RETAIL_PRODUCTS = [
  { sku: `${marker}-SP-01`, name: 'Sản phẩm bán lẻ Test 01', price: 120_000 },
  { sku: `${marker}-SP-02`, name: 'Sản phẩm bán lẻ Test 02', price: 180_000 },
] as const;
export const S12_STOCK = 30;
export const S12_CUSTOMER = {
  code: `${marker}-KH-01`, name: 'Khách hàng Test Nội bộ', email: 'noibo-s12@example.com', phone: '0900000912',
} as const;
export const S12_CASH = { code: `${marker}-CASH`, name: 'Quỹ tiền mặt Test S12', balance: 50_000_000 } as const;
export const S12_CODES = {
  supplier: `${marker}-NCC`, material: `${marker}-NPL`, po: `${marker}-PO`,
  paymentSo: `${marker}-SO-TT`, paymentNote: `${marker} Phiếu thu nháp Test`,
  gcSo: `${marker}-SO-GC`, gcPfo: `${marker}-PFO-GC`,
} as const;

export async function ensureRetail(ctx: S12Context) {
  const { manager, inventory } = ctx;
  let changed = false;
  const customers = manager.getRepository(Customer);
  if (!await customers.existsBy({ code: S12_CUSTOMER.code })) {
    await ctx.customers.create({ ...S12_CUSTOMER, type: CustomerType.CUSTOMER });
    changed = true;
  }
  for (const [index, demo] of S12_RETAIL_PRODUCTS.entries()) {
    const reference_code = `${marker}-OPEN-${index + 1}`;
    changed = await manager.transaction(async tx => {
      const products = tx.getRepository(Product);
      let created = false;
      const product = await products.findOneBy({ sku: demo.sku }) ?? (created = true, await products.save({
        sku: demo.sku, name: demo.name, product_type: 'STANDARD', unit: 'cái',
        base_price: demo.price, cost_price: Math.round(demo.price * 0.4),
      }));
      if (!await tx.getRepository(StockHistory).existsBy({
        item_type: 'PRODUCT', item_id: product.id, type: 'OPENING', reference_code,
      })) {
        await inventory.adjustStock('OPENING', 'PRODUCT', product.id, S12_STOCK, reference_code,
          'Tồn đầu dữ liệu Test S12', DEMO_WAREHOUSE, WAREHOUSE_ACTOR, tx);
        created = true;
      }
      return created;
    }) || changed;
  }
  return changed;
}

export async function ensureCash(ctx: S12Context) {
  const repo = ctx.manager.getRepository(CashAccount);
  const existing = await repo.findOneBy({ code: S12_CASH.code });
  if (existing) {
    if (!existing.is_active || existing.type !== 'CASH') throw new Error(`Quỹ ${S12_CASH.code} không sẵn sàng.`);
    return false;
  }
  await ctx.cashAccounts.create({
    code: S12_CASH.code, name: S12_CASH.name, type: 'CASH', initial_balance: S12_CASH.balance,
  });
  return true;
}

// FIN-013: PO vật tư đã nhận đủ hàng, chưa có phiếu chi.
export async function ensureUnpaidPo(ctx: S12Context) {
  const { manager, purchasing } = ctx;
  const orders = manager.getRepository(PurchaseOrder);
  const existing = await orders.findOneBy({ po_code: S12_CODES.po });
  if (existing && existing.note !== marker) throw new Error(`Mã ${S12_CODES.po} đã được sử dụng.`);
  if (existing && [POStatus.DELIVERED, POStatus.COMPLETED].includes(existing.status)) return false;

  await ensureSupplyFixtures(ctx, 'S05'); // bảo đảm kho NPL tồn tại
  const suppliers = manager.getRepository(Supplier);
  const supplier = await suppliers.findOneBy({ code: S12_CODES.supplier }) ?? await suppliers.save({
    code: S12_CODES.supplier, name: 'Nhà cung cấp Test S12', type: SupplierType.MATERIAL,
    email: 'supplier-s12@example.com',
  });
  const materials = manager.getRepository(Material);
  const material = await materials.findOneBy({ code: S12_CODES.material }) ?? await materials.save({
    code: S12_CODES.material, name: 'Nguyên phụ liệu Test S12', unit: 'cái',
  });
  const date = await accountingDate(ctx, 3);
  let po = existing ?? await purchasing.createPO({
    po_code: S12_CODES.po, supplier_id: supplier.id, note: marker,
    items: [{ material_id: material.id, description: material.name, quantity: 10, unit_price: 20_000 }],
  });
  if (po.status === POStatus.DRAFT) po = await purchasing.transitionPO(po.id, POStatus.CONFIRMED);
  if (po.status === POStatus.CONFIRMED) await purchasing.transitionPO(po.id, POStatus.ORDERED);
  await receivePurchase(ctx, po.id, `${marker}-PNK`, { material_id: material.id }, 10, date, MATERIAL_WAREHOUSE);
  return true;
}

// sales-payment-request-guide: đơn bán đã xác nhận có một phiếu thu nháp (đợt thanh toán chờ).
export async function ensureDraftPayment(ctx: S12Context) {
  const { manager, sales, finance } = ctx;
  const orders = manager.getRepository(SalesOrder);
  let order = await orders.findOneBy({ order_code: S12_CODES.paymentSo });
  if (order && order.note !== marker) throw new Error(`Mã ${S12_CODES.paymentSo} đã được sử dụng.`);
  const key = { reference_type: 'SALES', reference_code: S12_CODES.paymentSo, description: S12_CODES.paymentNote };
  const payments = manager.getRepository(Transaction);
  if (order && await payments.existsBy(key)) return false;

  const { customers, salesActor, accountId } = await ensureFixtures(ctx);
  const customer = customers.get(5)!;
  const date = dateOffset(ctx.now, 0);
  order ??= await sales.createOrder({
    order_code: S12_CODES.paymentSo, note: marker, order_date: date,
    customer_id: customer.id, customer_name: customer.name, require_invoice: false,
    items: [{ sku: S12_RETAIL_PRODUCTS[0].sku, quantity: 2, unit_price: S12_RETAIL_PRODUCTS[0].price }],
    user_id: salesActor.id, username: salesActor.username,
  });
  await sales.confirmOrder(order.id, salesActor);
  await finance.createPayment({
    client_request_id: `demo-s12-draft-${order.id}`, type: 'INCOME', status: 'DRAFT', date,
    refCode: S12_CODES.paymentSo, note: S12_CODES.paymentNote, amount: 100_000,
    customerName: customer.name, cash_account_id: accountId,
  });
  return true;
}

// INV-015: PO gia công đã xác nhận, gắn PFO, NPL chưa có phiếu xuất.
export async function ensureOutsourcingUnissued(ctx: S12Context) {
  const { manager, sales, demand, sourcing, purchasing } = ctx;
  const pfoRepo = manager.getRepository(ProductionFulfillmentOrder);
  const orders = manager.getRepository(SalesOrder);
  let order = await orders.findOneBy({ order_code: S12_CODES.gcSo });
  if (order && order.note !== marker) throw new Error(`Mã ${S12_CODES.gcSo} đã được sử dụng.`);
  const existingPfo = await pfoRepo.findOneBy({ code: S12_CODES.gcPfo });
  if (existingPfo && existingPfo.sales_order_id !== order?.id) throw new Error(`Mã ${S12_CODES.gcPfo} đã được sử dụng.`);

  const { customers, salesActor } = await ensureFixtures(ctx);
  const { product, supplier, process } = await ensureSupplyFixtures(ctx, 'S04');
  const quantity = 3;
  const date = order ? dateOffset(order.order_date, 0) : await accountingDate(ctx, 2);
  order ??= await sales.createOrder({
    order_code: S12_CODES.gcSo, note: marker, order_date: date,
    customer_id: customers.get(6)!.id, customer_name: customers.get(6)!.name, require_invoice: false,
    items: [{ sku: productionSku('S04'), quantity, unit_price: UNIT_PRICE }],
    user_id: salesActor.id, username: salesActor.username,
  });
  await sales.confirmOrder(order.id, salesActor);
  const pfo = existingPfo ?? await demand.generatePfo({
    orderCode: S12_CODES.gcSo, code: S12_CODES.gcPfo, start_date: date, end_date: date,
  });
  const milestoneKey = { pfo_id: pfo.id, milestone_type: PfoMilestoneType.SEWING };
  if (!await manager.getRepository(PfoMilestone).existsBy(milestoneKey)) {
    await sourcing.updateProcessRouting(pfo.id, [{
      ...milestoneKey, step_name: process!.name, product_id: product!.id, product_name: product!.name,
      planned_quantity: quantity, vendor_id: supplier!.id, vendor_name: supplier!.name, unit_price: 30_000,
    }]);
  }
  const poRepo = manager.getRepository(PurchaseOrder);
  const poKey = { pfo_id: pfo.id, supplier_id: supplier!.id, type: POType.OUTSOURCING };
  let po = await poRepo.findOneBy(poKey);
  if (!po) {
    await sourcing.generatePos(pfo.id);
    po = await poRepo.findOneBy(poKey);
  }
  if (!po) throw new Error(`Thiếu PO gia công cho ${S12_CODES.gcPfo}.`);
  if (po.status !== POStatus.DRAFT) return !existingPfo;
  await purchasing.updatePO(po.id, { note: marker });
  await purchasing.transitionPO(po.id, POStatus.CONFIRMED);
  return true;
}

export const showcaseS12Scenario: Scenario<S12Context> = {
  code: 'S12',
  title: 'Dữ liệu video nhóm B: SP bán lẻ có tồn, quỹ test, PO đã nhận chưa chi, phiếu thu nháp, PO gia công chưa xuất NPL',
  async run(ctx) {
    const results = [
      await ensureRetail(ctx),
      await ensureCash(ctx),
      await ensureUnpaidPo(ctx),
      await ensureDraftPayment(ctx),
      await ensureOutsourcingUnissued(ctx),
    ];
    return results.some(Boolean) ? 'created' : 'skipped';
  },
};
