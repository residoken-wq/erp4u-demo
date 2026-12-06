import { In } from 'typeorm';
import { Customer, CustomerType } from '../../../customers/customer.entity';
import { FinanceService } from '../../../finance/finance.service';
import { Transaction } from '../../../finance/transaction.entity';
import { isExportedDeliveryStatus } from '../../../sales/delivery-status';
import { SalesDelivery } from '../../../sales/sales-delivery.entity';
import { SalesOrder, SalesOrderStatus } from '../../../sales/sales-order.entity';
import { SalesService } from '../../../sales/sales.service';
import { Scenario } from './index';
import { DEMO_WAREHOUSE, ensureFixtures, FixtureServices, productSku, UNIT_PRICE } from './fixtures';

export interface SalesScenarioContext extends FixtureServices {
  finance: FinanceService;
  sales: SalesService;
  now: Date;
}

type DeliveryLine = { sku: string; quantity: number };

const returnSale = {
  code: 'S06', title: 'Giao hàng và thu đủ trước khi trả',
  customer: 6, daysAgo: 12, quotation: false, share: 1,
  deliveries: [[{ sku: productSku(5), quantity: 4 }]],
};

const scenarios = [
  {
    code: 'S01', title: 'Lead, báo giá, giao hàng và thu đủ',
    customer: 1, daysAgo: 45, quotation: true, share: 1,
    deliveries: [[{ sku: productSku(1), quantity: 4 }]],
  },
  {
    code: 'S02', title: 'Giao hai đợt và thu một phần',
    customer: 2, daysAgo: 30, quotation: false, share: 0.5,
    deliveries: [
      [{ sku: productSku(2), quantity: 2 }],
      [{ sku: productSku(2), quantity: 4 }, { sku: productSku(3), quantity: 4 }],
    ],
  },
];

export function dateOffset(date: Date | string, days: number): string {
  const adjusted = new Date(date);
  adjusted.setUTCDate(adjusted.getUTCDate() + days);
  return adjusted.toISOString().slice(0, 10);
}

export function storedOrderDate(date: Date): string {
  // TypeORM hydrates the order's timestamp without time zone in local time.
  return dateOffset(new Date(date.getTime() - date.getTimezoneOffset() * 60_000), 0);
}

function orderLines(deliveries: DeliveryLine[][]) {
  const items = new Map<string, number>();
  for (const { sku, quantity } of deliveries.flat()) {
    items.set(sku, (items.get(sku) ?? 0) + quantity);
  }
  return Array.from(items, ([sku, quantity]) => ({ sku, quantity, unit_price: UNIT_PRICE }));
}

const saleScenario = (definition: typeof returnSale): Scenario<SalesScenarioContext> => ({
  code: definition.code,
  title: definition.title,
  async run(ctx) {
    const { manager, sales, inventory, finance, customers, now } = ctx;
    const { code, customer: customerNumber, quotation, share, deliveries, daysAgo } = definition;
    const marker = `DEMO-${code}`;
    const orderCode = `${marker}-SO`;
    const orders = manager.getRepository(SalesOrder);
    const deliveryRepo = manager.getRepository(SalesDelivery);
    const receipts = manager.getRepository(Transaction);
    const receiptKey = { reference_type: 'SALES', reference_code: orderCode, description: `${marker} Phiếu thu Test` };
    const deliveryCodes = deliveries.map((_, i) => `${marker}-GH-${i + 1}`);

    let order = await orders.findOneBy({ order_code: orderCode, note: marker });
    const receipt = await receipts.findOneBy(receiptKey);
    const priorDeliveries = new Map((await deliveryRepo.findBy({ code: In(deliveryCodes) }))
      .map(delivery => [delivery.code, delivery]));
    for (const delivery of priorDeliveries.values()) {
      if (delivery.order_id !== order?.id || delivery.note !== marker) {
        throw new Error(`Mã phiếu giao ${delivery.code} đã được sử dụng.`);
      }
    }
    const allExported = priorDeliveries.size === deliveryCodes.length &&
      [...priorDeliveries.values()].every(delivery => isExportedDeliveryStatus(delivery.status));
    if (order && receipt?.status === 'COMPLETED' &&
        allExported &&
        order.status === (quotation ? SalesOrderStatus.COMPLETED : SalesOrderStatus.DELIVERED)) {
      return 'skipped';
    }
    if (order && [SalesOrderStatus.CANCELLED, SalesOrderStatus.COMPLETED].includes(order.status)) {
      throw new Error(`Đơn ${orderCode} đã đóng nhưng kịch bản chưa đủ chứng từ.`);
    }
    if (!order && (receipt || await orders.existsBy({ order_code: orderCode }))) {
      throw new Error(`Mã ${orderCode} đã được sử dụng.`);
    }
    if (receipt && receipt.status !== 'COMPLETED') {
      throw new Error(`Phiếu thu ${marker} cần được kiểm tra trước khi chạy lại.`);
    }

    const desiredDate = dateOffset(now, -daysAgo);
    // Kiểm kỳ kế toán khoá dòng kỳ (pessimistic) nên phải chạy trong transaction.
    const date = order ? storedOrderDate(order.order_date) :
      (await manager.transaction(tx => finance.resolveAccountingDate(desiredDate, tx)))?.date ?? desiredDate;
    const receiptDate = dateOffset(date, deliveries.length + 1);
    if (!receipt) await manager.transaction(tx => finance.assertPeriodOpenForDate(receiptDate, tx));
    const fixtures = await ensureFixtures(ctx);
    const customer = fixtures.customers.get(customerNumber)!;
    const actor = fixtures.salesActor;
    if (!order) {
      order = await sales.createOrder({
        order_code: orderCode, note: marker, order_date: date,
        customer_id: customer.id, customer_name: customer.name,
        is_quotation: quotation, require_invoice: false,
        items: orderLines(deliveries), user_id: actor.id, username: actor.username,
      });
    }
    if (quotation && order.status === SalesOrderStatus.QUOTATION) {
      order = await sales.convertQuoteToSo(order.id, true);
    }
    if (quotation && await manager.getRepository(Customer).existsBy({ id: customer.id, type: CustomerType.LEAD })) {
      await customers.convertToCustomer(customer.id);
    }
    await sales.confirmOrder(order.id, actor);

    for (const [i, items] of deliveries.entries()) {
      const deliveryCode = deliveryCodes[i];
      const delivery = priorDeliveries.get(deliveryCode) ?? await sales.createDelivery(order.id, {
        code: deliveryCode, note: marker, date: dateOffset(date, i + 1), items,
        shipping_provider: 'OTHER',
      });
      if (!isExportedDeliveryStatus(delivery.status)) {
        await inventory.confirmStockExport(delivery.id, DEMO_WAREHOUSE, 'Nhân viên Kho Test');
      }
    }

    const delivered = await orders.findOneByOrFail({ id: order.id });
    if (delivered.status !== SalesOrderStatus.DELIVERED) {
      throw new Error(`Kho chưa xác nhận giao đủ cho ${orderCode}.`);
    }
    if (!receipt) {
      await finance.createPayment({
        date: receiptDate, refCode: orderCode, note: receiptKey.description,
        amount: Math.round(Number(delivered.total_amount) * share),
        customerName: customer.name, cash_account_id: fixtures.accountId,
      });
    }
    if (quotation) await sales.completeOrder(order.id);
    return 'created';
  },
});

export const salesScenarios = scenarios.map(saleScenario);
export const returnSaleScenario = saleScenario(returnSale);
