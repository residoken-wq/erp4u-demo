import { aggregateBuilder } from './finance-aggregate.mock';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { FinanceService } from '../finance.service';
import { Transaction } from '../transaction.entity';
import { Supplier } from '../../suppliers/supplier.entity';
import { Customer } from '../../customers/customer.entity';
import { CustomerCredit, CreditTransactionType } from '../../customers/customer-credit.entity';
import { SalesOrder, PaymentStatus } from '../../sales/sales-order.entity';

describe('FinanceService — Supplier Debt, Credit Summary, SO Sync & Reports (TEST-COV4)', () => {
  function createHarness(overrides?: {
    suppliers?: any[];
    transactions?: any[];
    customers?: any[];
    credits?: any[];
    salesOrders?: any[];
    po?: any;
    poBalance?: { received_payable_amount?: number; returned_payable_amount: number };
    returnSummary?: { returned_amount: number; credited_amount: number; refunded_amount: number };
    omitCreditRepos?: boolean;
  }) {
    const suppliers = (overrides?.suppliers ?? [
      { id: 1, name: 'NCC Demo 01', debt: 500000, credit_balance: 200000 },
    ]).map((s) => ({ ...s }));
    const transactions = (overrides?.transactions ?? []).map((t) => ({ ...t }));
    const customers = (overrides?.customers ?? [
      { id: 10, name: 'Khách hàng Test 01', credit_balance: 150000 },
    ]).map((c) => ({ ...c }));
    const credits = (overrides?.credits ?? []).map((c) => ({ ...c }));
    const salesOrders = (overrides?.salesOrders ?? []).map((o) => ({ ...o }));

    const supplierRepo: any = {
      findOne: jest.fn(async ({ where }: any) => suppliers.find((s) => s.id === where.id) ?? null),
      save: jest.fn(async (row: any) => {
        const idx = suppliers.findIndex((s) => s.id === row.id);
        if (idx >= 0) suppliers[idx] = { ...suppliers[idx], ...row };
        return row;
      }),
    };

    const transRepo: any = {
      createQueryBuilder: aggregateBuilder(transactions),
      findOne: jest.fn(async ({ where }: any) => {
        if (where?.reference_code && where?.reference_type) {
          return (
            transactions.find(
              (t) =>
                t.reference_code === where.reference_code &&
                t.reference_type === where.reference_type,
            ) ?? null
          );
        }
        return transactions.find((t) => t.id === where?.id) ?? null;
      }),
      find: jest.fn(async ({ where }: any = {}) => {
        return transactions.filter((t) => {
          if (where?.status && t.status !== where.status) return false;
          if (where?.is_accounting !== undefined && t.is_accounting !== where.is_accounting) return false;
          if (where?.reference_code && t.reference_code !== where.reference_code) return false;
          if (where?.reference_type && t.reference_type !== where.reference_type) return false;
          if (where?.type && t.type !== where.type) return false;
          return true;
        });
      }),
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (data: any) => {
        const saved = { id: data.id ?? transactions.length + 100, ...data };
        transactions.push(saved);
        return saved;
      }),
    };

    const orderRepo: any = {
      findOne: jest.fn(async ({ where }: any) => {
        return salesOrders.find((o) => o.order_code === where?.order_code) ?? null;
      }),
      save: jest.fn(async (row: any) => {
        const idx = salesOrders.findIndex((o) => o.id === row.id);
        if (idx >= 0) salesOrders[idx] = { ...salesOrders[idx], ...row };
        return row;
      }),
    };

    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity === Supplier) return supplierRepo;
        if (entity === Transaction) return transRepo;
        if (entity === SalesOrder) return orderRepo;
        throw new Error(`Unexpected entity ${entity?.name}`);
      }),
    };
    transRepo.manager = {
      transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)),
    };

    const purchasingService: any = {
      lockPaymentOrder: jest.fn(async () => overrides?.po ?? null),
      getPoNetPayable: jest.fn(async order => {
        const balance = overrides?.poBalance ?? { received_payable_amount: 400000, returned_payable_amount: 0 };
        return Math.min(Number(order.total_amount), balance.received_payable_amount) -
          Number(order.paid_amount) - balance.returned_payable_amount;
      }),
      updatePaymentById: jest.fn(async () => undefined),
    };

    const customerRepo: any = {
      findOne: jest.fn(async ({ where }: any) => customers.find((c) => c.id === where.id) ?? null),
    };
    const creditRepo: any = {
      find: jest.fn(async ({ where }: any) =>
        credits.filter((c) => c.customer_id === where.customer_id),
      ),
    };

    const salesReturnService: any = overrides?.returnSummary
      ? { getOrderReturnFinancialSummary: jest.fn(async () => overrides.returnSummary) }
      : undefined;

    const service: FinanceService = Object.assign(Object.create(FinanceService.prototype), {
      transRepo,
      orderRepo,
      purchasingService,
      customerRepo: overrides?.omitCreditRepos ? undefined : customerRepo,
      creditRepo: overrides?.omitCreditRepos ? undefined : creditRepo,
      salesReturnService,
    });

    return {
      service,
      suppliers,
      transactions,
      salesOrders,
      purchasingService,
      transRepo,
      orderRepo,
    };
  }

  describe('postSupplierBalanceEntry', () => {
    it.each([
      { amount: 0, document: 'DOC-01', request_key: 'K1' },
      { amount: Number.NaN, document: 'DOC-01', request_key: 'K2' },
      { amount: 1e13, document: 'DOC-01', request_key: 'K3' },
      { amount: 10.125, document: 'DOC-01', request_key: 'K4' },
      { amount: 1000, document: '   ', request_key: 'K5' },
      { amount: 1000, document: 'A'.repeat(251), request_key: 'K6' },
      { amount: 1000, document: 'DOC-01', request_key: '   ' },
    ])('rejects invalid input %j', async (payload) => {
      const { service } = createHarness();
      await expect(
        service.postSupplierBalanceEntry(1, payload as any, { id: 1, username: 'demo' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects applyCredit when amount <= 0 or po_id is not an integer', async () => {
      const { service } = createHarness();
      await expect(
        service.postSupplierBalanceEntry(
          1,
          { amount: -100, document: 'Cấn trừ', request_key: 'CR-1', po_id: 1 },
          { id: 1 },
          true,
        ),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.postSupplierBalanceEntry(
          1,
          { amount: 100, document: 'Cấn trừ', request_key: 'CR-2', po_id: 1.5 },
          { id: 1 },
          true,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws when supplier is missing or resulting debt becomes negative', async () => {
      const missingHarness = createHarness({ suppliers: [] });
      await expect(
        missingHarness.service.postSupplierBalanceEntry(
          999,
          { amount: 1000, document: 'Điều chỉnh', request_key: 'ADJ-1' },
          { id: 1 },
        ),
      ).rejects.toThrow('Nhà cung cấp không tồn tại');

      const negHarness = createHarness({
        suppliers: [{ id: 1, name: 'NCC Demo 01', debt: 500, credit_balance: 0 }],
      });
      await expect(
        negHarness.service.postSupplierBalanceEntry(
          1,
          { amount: -600, document: 'Giảm công nợ', request_key: 'ADJ-2' },
          { id: 1 },
        ),
      ).rejects.toThrow('Số dư công nợ không hợp lệ');
    });

    it('returns existing transaction on idempotent retry and rejects mismatched reuse', async () => {
      const existingTx = {
        id: 50,
        reference_code: 'SUP-1-KEY-1',
        reference_type: 'SUPPLIER_DEBT_ADJUSTMENT',
        allocations: [{ delta: 25000, document: 'Bù công nợ', po_id: undefined }],
      };
      const { service } = createHarness({ transactions: [existingTx] });

      const retry = await service.postSupplierBalanceEntry(
        1,
        { amount: 25000, document: 'Bù công nợ', request_key: 'KEY-1' },
        { id: 1 },
      );
      expect(retry).toEqual(existingTx);

      await expect(
        service.postSupplierBalanceEntry(
          1,
          { amount: 30000, document: 'Bù công nợ', request_key: 'KEY-1' },
          { id: 1 },
        ),
      ).rejects.toThrow('Mã yêu cầu đã được dùng cho bút toán khác');
    });

    it('validates PO ownership, POOLED/DRAFT status, credit balance, and payable cap when applyCredit = true', async () => {
      const wrongPo = createHarness({
        po: { id: 10, supplier_id: 2, type: 'MATERIAL', status: 'CONFIRMED', total_amount: 500000, paid_amount: 0 },
      });
      await expect(
        wrongPo.service.postSupplierBalanceEntry(
          1,
          { amount: 10000, document: 'Cấn trừ', request_key: 'C1', po_id: 10 },
          { id: 1 },
          true,
        ),
      ).rejects.toThrow('PO hoặc số dư tín dụng không hợp lệ');

      const pooledPo = createHarness({
        po: { id: 11, supplier_id: 1, type: 'POOLED', status: 'CONFIRMED', total_amount: 500000, paid_amount: 0 },
      });
      await expect(
        pooledPo.service.postSupplierBalanceEntry(
          1,
          { amount: 10000, document: 'Cấn trừ', request_key: 'C2', po_id: 11 },
          { id: 1 },
          true,
        ),
      ).rejects.toThrow('PO hoặc số dư tín dụng không hợp lệ');

      const overPayable = createHarness({
        po: { id: 12, po_code: 'PO-012', supplier_id: 1, type: 'MATERIAL', status: 'CONFIRMED', total_amount: 300000, paid_amount: 200000 },
        poBalance: { received_payable_amount: 250000, returned_payable_amount: 20000 },
      });
      // payable = min(300000, 250000) - 200000 - 20000 = 30000
      await expect(
        overPayable.service.postSupplierBalanceEntry(
          1,
          { amount: 30000.01, document: 'Cấn trừ', request_key: 'C3', po_id: 12 },
          { id: 1 },
          true,
        ),
      ).rejects.toThrow('Tín dụng vượt số tiền còn phải trả của PO');
    });

    it('applies supplier credit to PO, updates debt & credit_balance, and records nonCash transaction', async () => {
      const { service, suppliers, transactions, purchasingService } = createHarness({
        suppliers: [{ id: 1, name: 'NCC Demo 01', debt: 500000.5, credit_balance: 150000.25 }],
        po: { id: 12, po_code: 'PO-012', supplier_id: 1, type: 'MATERIAL', status: 'CONFIRMED', total_amount: 400000, paid_amount: 100000 },
        poBalance: { received_payable_amount: 300000, returned_payable_amount: 50000 },
      });

      const tx = await service.postSupplierBalanceEntry(
        1,
        { amount: 100000.25, document: 'Cấn trừ tín dụng PO-012', request_key: 'C4', po_id: 12 },
        { userId: 7, username: 'ketoan.demo' },
        true,
      );

      expect(purchasingService.updatePaymentById).toHaveBeenCalledWith(12, 100000.25, expect.anything());
      expect(suppliers[0].debt).toBe(400000.25);
      expect(suppliers[0].credit_balance).toBe(50000);
      expect(transactions).toHaveLength(1);
      expect(tx).toMatchObject({
        type: 'EXPENSE',
        amount: 100000.25,
        reference_type: 'SUPPLIER_CREDIT_APPLIED',
        reference_code: 'SUP-1-C4',
      });
      expect(tx.allocations[0]).toMatchObject({
        po_id: 12,
        poCode: 'PO-012',
        delta: -100000.25,
        debtBefore: 500000.5,
        debtAfter: 400000.25,
        creditBefore: 150000.25,
        creditAfter: 50000,
        nonCash: true,
      });
    });
  });

  describe('getCustomerCreditSummary', () => {
    it('throws BadRequestException when credit repos are missing and NotFoundException for unknown customer', async () => {
      const noRepos = createHarness({ omitCreditRepos: true });
      await expect(noRepos.service.getCustomerCreditSummary(10)).rejects.toThrow(BadRequestException);

      const missingCustomer = createHarness({ customers: [] });
      await expect(missingCustomer.service.getCustomerCreditSummary(999)).rejects.toThrow(NotFoundException);
    });

    it('enriches reversal linkage and filters order_offsets by orderCode', async () => {
      const { service } = createHarness({
        customers: [{ id: 10, name: 'Khách hàng Test 01', credit_balance: 80000 }],
        credits: [
          {
            id: 1,
            customer_id: 10,
            type: CreditTransactionType.USE,
            amount: 50000,
            reference_code: 'SO-001',
            reversed_credit_id: null,
            transaction_id: 201,
          },
          {
            id: 2,
            customer_id: 10,
            type: CreditTransactionType.ADD,
            amount: 50000,
            reference_code: 'SO-001',
            reversed_credit_id: 1,
            transaction_id: 202,
          },
          {
            id: 3,
            customer_id: 10,
            type: CreditTransactionType.USE,
            amount: 20000,
            reference_code: 'SO-002',
            reversed_credit_id: null,
            transaction_id: 203,
          },
        ],
      });

      const summary = await service.getCustomerCreditSummary(10, 'SO-001');
      expect(summary.customer_name).toBe('Khách hàng Test 01');
      expect(summary.credit_balance).toBe(80000);
      expect(summary.credits.find((c: any) => c.id === 1)).toMatchObject({
        is_reversed: true,
        reversed_by_credit_id: 2,
        reversed_by_transaction_id: 202,
      });
      expect(summary.order_offsets.map((c: any) => c.id)).toEqual([1, 2]);
    });
  });

  describe('syncSOPaymentStatus & getFinancialReport & getSummary', () => {
    it('marks fully returned zero-net SO as PAID when basePaidAmount > 0', async () => {
      const { service, salesOrders, orderRepo } = createHarness({
        salesOrders: [
          {
            id: 5,
            order_code: 'SO-RET-0',
            total_amount: 100000,
            paid_amount: 0,
            payment_status: PaymentStatus.UNPAID,
          },
        ],
        transactions: [
          {
            id: 1,
            type: 'INCOME',
            status: 'COMPLETED',
            amount: 100000,
            reference_code: 'SO-RET-0',
            reference_type: 'SALES',
          },
          {
            id: 2,
            type: 'EXPENSE',
            status: 'COMPLETED',
            amount: 100000,
            reference_code: 'SO-RET-0',
            reference_type: 'SALES_RETURN_REFUND',
          },
        ],
        returnSummary: { returned_amount: 100000, credited_amount: 0, refunded_amount: 100000 },
      });

      await service.syncSOPaymentStatus('SO-RET-0');
      expect(orderRepo.save).toHaveBeenCalledTimes(1);
      expect(salesOrders[0].paid_amount).toBe(0);
      expect(salesOrders[0].payment_status).toBe(PaymentStatus.PAID);
    });

    it('computes getFinancialReport and getSummary excluding non-cashflow entries and handling zero data', async () => {
      const { service } = createHarness({
        transactions: [
          { id: 1, status: 'COMPLETED', is_accounting: true, type: 'INCOME', amount: 300000, reference_type: 'SALES' },
          { id: 2, status: 'COMPLETED', is_accounting: true, type: 'EXPENSE', amount: 120000, reference_type: 'PURCHASE' },
          { id: 3, status: 'COMPLETED', is_accounting: false, type: 'INCOME', amount: 50000, reference_type: 'SUPPLIER_DEBT_ADJUSTMENT' },
        ],
      });

      const report = await service.getFinancialReport('2026-11');
      expect(report.summary).toEqual({ income: 300000, expense: 120000, profit: 180000 });

      const cashSummary = await service.getSummary();
      expect(cashSummary).toEqual({ income: 300000, expense: 120000, balance: 180000 });

      const empty = createHarness({ transactions: [] });
      expect(await empty.service.getSummary()).toEqual({ income: 0, expense: 0, balance: 0 });
    });
  });
});
