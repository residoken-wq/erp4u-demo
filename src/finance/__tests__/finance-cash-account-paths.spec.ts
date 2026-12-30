import { BadRequestException } from '@nestjs/common';
import { FinanceService } from '../finance.service';
import { CashAccountsService } from '../cash-accounts.service';
import { Transaction } from '../transaction.entity';
import { SalesService } from '../../sales/sales.service';
import { SalesOrder } from '../../sales/sales-order.entity';
import { SalesOrderItem } from '../../sales/sales-order-item.entity';
import { Customer } from '../../customers/customer.entity';
import { InventoryStock } from '../../inventory/inventory-stock.entity';
import {
  FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS,
  UNCLASSIFIED_ACCOUNT_CODE,
} from '../cash-account.utils';

describe('All transaction creation paths require or resolve cash account (P0-PKG6)', () => {
  const accounts = [
    { id: 1, code: UNCLASSIFIED_ACCOUNT_CODE, name: 'Chưa phân loại', type: 'UNCLASSIFIED', is_system: true, is_active: true, is_default: false },
    { id: 2, code: 'CASH_MAIN', name: 'Quỹ tiền mặt', type: 'CASH', is_system: false, is_active: true, is_default: true },
    { id: 3, code: 'BANK_VCB', name: 'Vietcombank', type: 'BANK', is_system: false, is_active: true, is_default: false, account_number: '1234567890' },
    { id: 4, code: 'OLD_BANK', name: 'Tài khoản cũ', type: 'BANK', is_system: false, is_active: false, is_default: false },
  ];

  function setupFinance(configOverrides?: Record<string, string>) {
    const config: Record<string, string> = {
      [FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS.DEFAULT_ACCOUNT_ID]: '2',
      [FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS.DEFAULT_CASH_ACCOUNT_ID]: '2',
      [FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS.DEFAULT_BANK_ACCOUNT_ID]: '3',
      ...configOverrides,
    };

    const accountRepo: any = {
      find: jest.fn().mockResolvedValue(accounts),
      findOne: jest.fn(async ({ where }: any) => {
        if (where?.id !== undefined) return accounts.find((a) => a.id === Number(where.id)) ?? null;
        if (where?.code !== undefined) return accounts.find((a) => a.code === where.code) ?? null;
        return null;
      }),
    };

    const transRepo: any = {
      create: jest.fn((data) => ({ ...data })),
      save: jest.fn(async (data) => ({ id: 77, ...data })),
      findOne: jest.fn().mockResolvedValue(null),
      find: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    const ordersRepo: any = {
      findOne: jest.fn(async ({ where }) => where.id === 20
        ? { id: 20, order_code: 'SO-001', status: 'DELIVERED' } : null),
      save: jest.fn(),
    };

    const deliveryRepo: any = {
      findOne: jest.fn().mockResolvedValue({
        id: 10,
        order_id: 20,
        code: 'PXK-001',
        shipping_cost: 50000,
        delivery_date: '2026-12-03',
        sales_order: { order_code: 'SO-001', status: 'DELIVERED' },
      }),
      find: jest.fn().mockResolvedValue([
        {
          id: 10,
          order_id: 20,
          code: 'PXK-001',
          shipping_cost: 50000,
          shipping_carrier: 'GHTK',
          sales_order: { order_code: 'SO-001', status: 'DELIVERED' },
        },
      ]),
    };

    const catRepo: any = {
      findOne: jest.fn().mockResolvedValue({ id: 5, name: 'Chi phí Vận chuyển & Logistics', type: 'EXPENSE' }),
    };

    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity === Transaction) return transRepo;
        if (entity?.name === 'SalesDelivery') return deliveryRepo;
        if (entity?.name === 'CashAccount') return accountRepo;
        return ordersRepo;
      }),
    };
    transRepo.manager = {
      transaction: jest.fn(async (cb: any) => cb(manager)),
    };

    const po = { id: 1, po_code: 'PO-001', supplier_id: 8, supplier: { id: 8, name: 'NCC Demo' } };
    const purchasingService: any = {
      getPOByCode: jest.fn().mockResolvedValue({ supplier_id: 8, supplier: { name: 'NCC Demo' } }),
      getPOById: jest.fn().mockResolvedValue(null),
      lockPaymentOrders: jest.fn(async (refs: { id?: number; code?: string }[]) => {
        const byRef = new Map(refs.flatMap(({ id, code }) =>
          id === po.id || code === po.po_code ? [[id ? `id:${id}` : `code:${code}`, po] as const] : [],
        ));
        return { byRef, locked: new Map([[po.id, po]]) };
      }),
      updatePayments: jest.fn(),
      updatePayment: jest.fn(),
      updatePaymentById: jest.fn(),
    };

    const systemService: any = {
      getValue: jest.fn(async (k: string) => config[k] ?? ''),
      setValue: jest.fn(),
    };

    const cashAccountsService = new CashAccountsService(
      accountRepo,
      transRepo,
      undefined,
      systemService,
    );

    const financeService = new FinanceService(
      transRepo,
      catRepo,
      ordersRepo,
      deliveryRepo,
      purchasingService,
      null as any,
      null as any,
      cashAccountsService,
    );

    return { financeService, transRepo, config };
  }

  it('requires valid active non-UNCLASSIFIED cash_account_id on manual createTransaction', async () => {
    const { financeService, transRepo } = setupFinance();

    await expect(
      financeService.createTransaction({ type: 'EXPENSE', amount: 100000, date: '2026-12-03' }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      financeService.createTransaction({ type: 'EXPENSE', amount: 100000, cash_account_id: 1 }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      financeService.createTransaction({ type: 'EXPENSE', amount: 100000, cash_account_id: 4 }),
    ).rejects.toThrow(BadRequestException);

    const saved = await financeService.createTransaction({
      type: 'EXPENSE',
      amount: 100000,
      date: '2026-12-03',
      cash_account_id: 3,
    });
    expect(saved.cash_account_id).toBe(3);
    expect(transRepo.save).toHaveBeenCalled();
  });

  it('requires cash_account_id on SO payment, PO payment, and bulk PO payment', async () => {
    const { financeService } = setupFinance();

    await expect(
      financeService.createPayment({ refCode: 'SO-001', amount: 500000 }),
    ).rejects.toThrow(BadRequestException);

    const soPayment = await financeService.createPayment({
      refCode: 'SO-001',
      amount: 500000,
      cash_account_id: 2,
    });
    expect(soPayment.cash_account_id).toBe(2);

    await expect(
      financeService.createPOPayment({ client_request_id: 'golive-createPOPayment-1', poCode: 'PO-001', amount: 200000 }),
    ).rejects.toThrow(BadRequestException);

    const poPayment = await financeService.createPOPayment({
      client_request_id: 'golive-createPOPayment-2',
      poCode: 'PO-001',
      amount: 200000,
      cash_account_id: 3,
    });
    expect(poPayment.cash_account_id).toBe(3);

    await expect(
      financeService.createBulkPoPayment({ client_request_id: 'golive-createBulkPoPayment-3', po_ids: [1], amount: 100000 }),
    ).rejects.toThrow(BadRequestException);
  });

  it('keeps cash_account_id null for non-cash entries (COGS, NPL, reversals, debt offsets) without requiring account, while auto-assigning SHIPPING', async () => {
    const { financeService } = setupFinance({
      [FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS.DEFAULT_ACCOUNT_ID]: '3',
    });

    const cogsTx = await financeService.createTransaction({
      date: '2026-12-03',
      type: 'EXPENSE',
      amount: 150000,
      reference_type: 'GOODS_ISSUE_PRODUCT',
      reference_code: 'PXK-001',
    });
    expect(cogsTx.cash_account_id).toBeNull();

    const nplTx = await financeService.createTransaction({
      date: '2026-12-03',
      type: 'EXPENSE',
      amount: 200000,
      reference_type: 'GOODS_ISSUE_NPL',
      reference_code: 'PXK-NPL-001',
      cash_account_id: 3, // Even if passed, non-cash entry stays null
    });
    expect(nplTx.cash_account_id).toBeNull();

    const offsetTx = await financeService.createTransaction({
      date: '2026-12-03',
      type: 'INCOME',
      amount: 80000,
      reference_type: 'PURCHASE_RETURN_DEBT_OFFSET',
      reference_code: 'RET-001',
    });
    expect(offsetTx.cash_account_id).toBeNull();

    const shipRes = await financeService.createOrUpdateDeliveryShippingExpense(10);
    expect(shipRes.transaction?.cash_account_id).toBe(3);

    const batchShipRes = await financeService.createBatchDeliveryExpense([10]);
    expect(batchShipRes.transaction?.cash_account_id).toBe(3);
  });

  it('requires cash_account_id for manual cash-flow entries including PAYSLIP and SALES_REFUND', async () => {
    const { financeService } = setupFinance();

    await expect(
      financeService.createTransaction({
        date: '2026-12-03',
        type: 'EXPENSE',
        amount: 5000000,
        reference_type: 'PAYSLIP',
        reference_code: 'PAYSLIP-1',
      }),
    ).rejects.toThrow(BadRequestException);

    const payslipTx = await financeService.createTransaction({
      date: '2026-12-03',
      type: 'EXPENSE',
      amount: 5000000,
      reference_type: 'PAYSLIP',
      reference_code: 'PAYSLIP-1',
      cash_account_id: 3,
    });
    expect(payslipTx.cash_account_id).toBe(3);

    const refundTx = await financeService.createTransaction({
      date: '2026-12-03',
      type: 'EXPENSE',
      amount: 100000,
      reference_type: 'SALES_REFUND',
      reference_code: 'SO-001',
      cash_account_id: 2,
    });
    expect(refundTx.cash_account_id).toBe(2);
  });

  it('keeps cash_account_id null when updating a non-cash transaction', async () => {
    const { financeService, transRepo } = setupFinance();
    transRepo.findOne.mockResolvedValue({
      id: 88,
      type: 'EXPENSE',
      status: 'COMPLETED',
      amount: 150000,
      reference_type: 'GOODS_ISSUE_PRODUCT',
      is_accounting: false,
      cash_account_id: null,
    });

    await financeService.updateTransaction(88, {
      description: 'Cập nhật diễn giải giá vốn',
      cash_account_id: 2,
    });
    expect(transRepo.update).toHaveBeenCalledWith(
      88,
      expect.objectContaining({
        description: 'Cập nhật diễn giải giá vốn',
        cash_account_id: null,
      }),
    );
  });

  it('rejects null or UNCLASSIFIED account on updateTransaction and validates approveTransaction account', async () => {
    const { financeService, transRepo } = setupFinance();
    transRepo.findOne.mockResolvedValue({
      id: 77,
      type: 'EXPENSE',
      status: 'DRAFT',
      amount: 50000,
      is_accounting: false,
      cash_account_id: 2,
    });

    await expect(
      financeService.updateTransaction(77, { cash_account_id: null }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      financeService.updateTransaction(77, { cash_account_id: 1 }),
    ).rejects.toThrow(BadRequestException);

    const approved = await financeService.approveTransaction(77, {
      cash_account_id: 3,
      date: '2026-12-03',
    });
    expect(approved.success).toBe(true);
    expect(approved.transaction?.cash_account_id).toBe(3);
  });

  it('wires POS checkout payments with explicit or channel-default cash_account_id', async () => {
    const { financeService } = setupFinance();

    const mockOrderRepo: any = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((o) => ({ id: 1, ...o })),
      save: jest.fn(async (o) => ({ id: 1, ...o })),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      })),
    };
    const mockItemRepo: any = {
      create: jest.fn((i) => i),
      save: jest.fn(async (i) => i),
    };
    const mockTransRepo: any = {
      create: jest.fn((t) => t),
      save: jest.fn(async (t) => ({ id: 1, ...t })),
    };
    const mockStockRepo: any = {
      findOne: jest.fn().mockResolvedValue({ quantity: 100 }),
    };
    const mockCustomerRepo: any = {
      findOne: jest.fn().mockResolvedValue(null),
    };
    const mockManager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity === SalesOrder) return mockOrderRepo;
        if (entity === SalesOrderItem) return mockItemRepo;
        if (entity === Transaction) return mockTransRepo;
        if (entity === InventoryStock) return mockStockRepo;
        if (entity === Customer) return mockCustomerRepo;
        return { findOne: jest.fn(), save: jest.fn(async (x) => x), create: jest.fn((x) => x) };
      }),
    };

    const salesService = new SalesService(
      mockOrderRepo,
      mockItemRepo,
      {} as any,
      {} as any,
      { delete: jest.fn() } as any,
      { findOne: jest.fn().mockResolvedValue({ id: 1, items: [] }), save: jest.fn() } as any,
      { find: jest.fn().mockResolvedValue([]) } as any,
      { getValue: jest.fn().mockResolvedValue('false'), logAction: jest.fn() } as any,
      mockTransRepo,
      {} as any,
      {} as any,
      {} as any,
      { delete: jest.fn() } as any,
      {} as any,
      {} as any,
      { findOne: jest.fn().mockResolvedValue({ id: 101, sku: 'SKU-1', name: 'SP 1', base_price: 50000, product_type: 'STANDARD' }), getComboComponents: jest.fn().mockResolvedValue([]) } as any,
      { adjustStock: jest.fn().mockResolvedValue({}), getStockQuantity: jest.fn().mockResolvedValue(100) } as any,
      {} as any,
      { create: jest.fn() } as any,
      { createSOProject: jest.fn(), cancelSOProject: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      undefined,
      undefined,
      undefined,
      { hasAny: jest.fn().mockResolvedValue(true) } as any,
      { transaction: jest.fn(async (cb: any) => cb(mockManager)) } as any,
      financeService,
    );

    // 1. Transfer without explicit cash_account_id resolves default BANK account (id: 3)
    await salesService.posCheckout(
      {
        client_request_id: 'REQ-DEFAULT-TRANSFER',
        items: [{ product_id: 101, sku: 'SKU-1', quantity: 1 }],
        payments: [{ method: 'TRANSFER', amount: 50000 }],
      },
      { username: 'cashier1' },
    );
    expect(mockTransRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ cash_account_id: 3 }),
    );

    // 2. Explicit invalid (UNCLASSIFIED) cash_account_id is rejected
    await expect(
      salesService.posCheckout(
        {
          client_request_id: 'REQ-CASH-SCOPE',
          items: [{ product_id: 101, sku: 'SKU-1', quantity: 1 }],
          payments: [{ method: 'CASH', amount: 50000, cash_account_id: 1 }],
        },
        { username: 'cashier1' },
      ),
    ).rejects.toThrow(BadRequestException);
  });
});
