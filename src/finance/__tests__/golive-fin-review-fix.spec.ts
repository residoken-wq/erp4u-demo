jest.mock('sanitize-html', () => jest.fn((html: string) => html));

import { BadRequestException } from '@nestjs/common';
import { SalesOrderStatus, PaymentStatus } from '../../sales/sales-order.entity';
import { FinanceService } from '../finance.service';
import { findOrderPayments, loadOrderPaymentSummaryMap } from '../order-payment';
import { computeOrderReceivableFromPayments } from '../order-receivable';

const ORDER_CODE = 'SO-FINREV-01';
const receipt3m = {
  id: 1, type: 'INCOME', status: 'COMPLETED', date: '2026-12-10', amount: 3_000_000,
  reference_type: 'SALES', reference_code: ORDER_CODE,
};
// Hoàn NPL khi trả hàng: INCOME gắn allocations về mã đơn bán, không phải tiền khách trả.
const nplReturn2m = {
  id: 2, type: 'INCOME', status: 'COMPLETED', date: '2026-12-11', amount: 2_000_000,
  reference_type: 'GOODS_RETURN_NPL', reference_code: 'RET-NPL-TEST-01',
  allocations: [{ refCode: ORDER_CODE, amount: 2_000_000 }],
};

function setupReceiptHarness(ordersList: any[], existingTxs: any[] = []) {
  const savedTxs: any[] = existingTxs.map(t => ({ ...t }));
  const transRepo: any = {
    create: jest.fn((d: any) => ({ ...d })),
    save: jest.fn(async (d: any) => {
      const saved = { id: savedTxs.length + 100, ...d };
      savedTxs.push(saved);
      return saved;
    }),
    find: jest.fn(async () => savedTxs.filter(t => t.status === 'COMPLETED')),
    findOne: jest.fn(async ({ where }: any) => savedTxs.find(t => t.id === where?.id) ?? null),
  };
  const orderRepo: any = {
    findOne: jest.fn(async ({ where }: any) => ordersList.find(o => o.order_code === where?.order_code) ?? null),
    save: jest.fn(async (o: any) => o),
  };
  const manager: any = {
    getRepository: jest.fn((entity: any) => (entity?.name === 'Transaction' ? transRepo : orderRepo)),
  };
  transRepo.manager = { transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)) };
  const financeService = new FinanceService(
    transRepo,
    {} as any,
    orderRepo,
    {} as any,
    { lockPaymentOrders: jest.fn().mockResolvedValue({ byRef: new Map(), locked: new Map() }) } as any,
    {} as any,
    {} as any,
    { resolveAccountForWrite: jest.fn(async (id: any) => Number(id || 1)) } as any,
  );
  return { financeService, transRepo, orderRepo };
}

const order10m = () => ({
  id: 1, order_code: ORDER_CODE, status: SalesOrderStatus.DELIVERED, total_amount: 10_000_000,
  paid_amount: 0, payment_status: PaymentStatus.UNPAID,
});

describe('GOLIVE-FIN-REVIEW-FIX', () => {
  describe('1: NPL/COGS reversal INCOME rows are not customer payments', () => {
    it('order 10M, receipt 3M, NPL return 2M -> paid 3M, remaining 7M', async () => {
      const rec = computeOrderReceivableFromPayments(
        { id: 1, order_code: ORDER_CODE, total_amount: 10_000_000 },
        [receipt3m, nplReturn2m] as any,
        undefined,
        { fallbackToRecordedPaid: false },
      );
      expect(rec.paidAmount).toBe(3_000_000);
      expect(rec.remaining).toBe(7_000_000);

      const repo: any = { find: jest.fn().mockResolvedValue([receipt3m, nplReturn2m]) };
      const rows = await findOrderPayments(repo, [ORDER_CODE]);
      expect(rows.map(r => r.id)).toEqual([1]);
      const map = await loadOrderPaymentSummaryMap(repo, [ORDER_CODE]);
      expect(map.get(ORDER_CODE)?.paid_amount).toBe(3_000_000);
    });

    it('syncSOPaymentStatus keeps the order PARTIAL_PAID at 3M', async () => {
      const order = order10m();
      const { financeService } = setupReceiptHarness([order], [receipt3m, nplReturn2m]);
      await financeService.syncSOPaymentStatus(ORDER_CODE);
      expect(order.paid_amount).toBe(3_000_000);
      expect(order.payment_status).toBe(PaymentStatus.PARTIAL_PAID);
    });

    it('over-collection cap accepts a 7M receipt and rejects anything above', async () => {
      const { financeService } = setupReceiptHarness([order10m()], [receipt3m, nplReturn2m]);
      await expect(
        financeService.createPayment({ refCode: ORDER_CODE, amount: 7_000_001, cash_account_id: 1 }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        financeService.createPayment({ refCode: ORDER_CODE, amount: 7_000_000, cash_account_id: 1 }),
      ).resolves.toMatchObject({ amount: 7_000_000 });
    });
  });

  describe('2: multi-order receipt must carry allocations', () => {
    const orders = [
      { id: 1, order_code: 'SO-FINREV-A', status: SalesOrderStatus.DELIVERED, total_amount: 500_000 },
      { id: 2, order_code: 'SO-FINREV-B', status: SalesOrderStatus.DELIVERED, total_amount: 500_000 },
    ];

    it('rejects INCOME with 2+ selected orders and no allocations', async () => {
      const { financeService, transRepo } = setupReceiptHarness(orders);
      await expect(
        financeService.createTransaction({
          type: 'INCOME', reference_code: null, amount: 300_000, cash_account_id: 1,
          order_codes: ['SO-FINREV-A', 'SO-FINREV-B'], allocations: [],
        }),
      ).rejects.toThrow(/phân bổ/);
      expect(transRepo.save).not.toHaveBeenCalled();
    });

    it('accepts the same receipt once allocations are present and does not persist order_codes', async () => {
      const { financeService, transRepo } = setupReceiptHarness(orders);
      await financeService.createTransaction({
        type: 'INCOME', reference_code: null, amount: 300_000, cash_account_id: 1,
        order_codes: ['SO-FINREV-A', 'SO-FINREV-B'],
        allocations: [{ refCode: 'SO-FINREV-A', amount: 150_000 }, { refCode: 'SO-FINREV-B', amount: 150_000 }],
      });
      expect(transRepo.save).toHaveBeenCalledTimes(1);
      expect(transRepo.save.mock.calls[0][0]).not.toHaveProperty('order_codes');
    });
  });

  describe('3: allocations to unknown order codes', () => {
    const orders = [{ id: 1, order_code: 'SO-FINREV-A', status: SalesOrderStatus.DELIVERED, total_amount: 500_000 }];

    it('rejects a sales receipt naming the unknown code', async () => {
      const { financeService } = setupReceiptHarness(orders);
      await expect(
        financeService.createPayment({
          amount: 300_000,
          allocations: [{ refCode: 'SO-FINREV-A', amount: 100_000 }, { refCode: 'SO-FINREV-404', amount: 200_000 }],
          cash_account_id: 1,
        }),
      ).rejects.toThrow(/SO-FINREV-404/);
      await expect(
        financeService.createTransaction({
          type: 'INCOME', amount: 300_000, cash_account_id: 1,
          allocations: [{ refCode: 'SO-FINREV-A', amount: 100_000 }, { refCode: 'SO-FINREV-404', amount: 200_000 }],
        }),
      ).rejects.toThrow(/SO-FINREV-404/);
    });

    it('still accepts free income allocated only to non-order references', async () => {
      const { financeService, transRepo } = setupReceiptHarness(orders);
      await financeService.createTransaction({
        type: 'INCOME', amount: 200_000, cash_account_id: 1,
        allocations: [{ refCode: 'HD-TEST-01', amount: 200_000 }],
      });
      expect(transRepo.save).toHaveBeenCalledTimes(1);
    });
  });
});
