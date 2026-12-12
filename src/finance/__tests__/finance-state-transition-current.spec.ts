import { BadRequestException } from '@nestjs/common';
import { FinanceService } from '../finance.service';
import { Transaction } from '../transaction.entity';
import { SalesOrderStatus } from '../../sales/sales-order.entity';

describe('FinanceService — Hành vi cập nhật status giao dịch qua PUT / updateTransaction (TEST-COV14)', () => {
  let repo: any;
  let orders: any;
  let purchasing: any;
  let service: FinanceService;

  const makeTx = (overrides: Partial<any> = {}) => ({
    id: 1,
    code: 'PT-TEST-01',
    type: 'EXPENSE',
    status: 'DRAFT',
    amount: 500000,
    date: '2026-12-01',
    reference_type: 'OTHER',
    reference_code: null,
    allocations: null,
    is_accounting: false,
    description: 'Chi phí test 01',
    ...overrides,
  });

  beforeEach(() => {
    let currentTx: any = null;
    repo = {
      create: jest.fn((data) => ({ ...data })),
      findOne: jest.fn(async () => currentTx),
      find: jest.fn().mockResolvedValue([]),
      update: jest.fn(async (_id, patch) => {
        currentTx = { ...currentTx, ...patch };
        return { affected: 1 };
      }),
      delete: jest.fn(),
      save: jest.fn(async (data) => data),
    };
    orders = {
      findOne: jest.fn().mockResolvedValue(null),
      save: jest.fn(async (o) => o),
    };
    repo.manager = {
      transaction: async (callback: any) =>
        callback({ getRepository: (entity: any) => (entity === Transaction ? repo : orders) }),
    };
    purchasing = {
      getPOByCode: jest.fn().mockResolvedValue(null),
      getPOById: jest.fn().mockResolvedValue(null),
      updatePayments: jest.fn(),
    };
    service = new FinanceService(repo, null, orders, null, purchasing, null, null);
    (repo as any).__setCurrent = (tx: any) => {
      currentTx = tx;
    };
  });

  it.each([
    ['DRAFT', 'COMPLETED'],
    ['COMPLETED', 'DRAFT'],
    ['CANCELLED', 'COMPLETED'],
  ])('rejects changing transaction status from %s to %s in a general update', async (source, target) => {
    (repo as any).__setCurrent(makeTx({ status: source, reference_type: 'OPERATING' }));
    await expect(service.updateTransaction(1, { status: target })).rejects.toThrow(BadRequestException);
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('omits unchanged status from the update', async () => {
    (repo as any).__setCurrent(makeTx({ status: 'DRAFT', reference_type: 'OPERATING' }));
    await service.updateTransaction(1, { status: 'DRAFT', description: 'Demo' });
    expect(repo.update).toHaveBeenCalledWith(1, expect.objectContaining({ description: 'Demo' }));
    expect(repo.update.mock.calls[0][1]).not.toHaveProperty('status');
  });

  it('requires the accounting action and a completed transaction', async () => {
    (repo as any).__setCurrent(makeTx());
    await expect(service.updateTransaction(1, { is_accounting: true })).rejects.toThrow(BadRequestException);
    await expect(service.accountTransaction(1, { accounting_invoice_code: 'DEMO', accounting_note: '' }))
      .rejects.toThrow(BadRequestException);
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('rejects approval from a cancelled transaction', async () => {
    (repo as any).__setCurrent(makeTx({ status: 'CANCELLED', reference_type: 'OPERATING' }));
    await expect(service.approveTransaction(1, {})).rejects.toThrow(BadRequestException);
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('PUT giao dịch vẫn chặn sửa status đối với phiếu thu SO đã COMPLETED hoặc phiếu chi đơn mua (PO)', async () => {
    (repo as any).__setCurrent(
      makeTx({ type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-TEST-01' }),
    );
    orders.findOne.mockResolvedValue({ id: 99, order_code: 'SO-TEST-01', status: SalesOrderStatus.SO_PENDING });
    await expect(service.updateTransaction(1, { status: 'DRAFT' })).rejects.toThrow(BadRequestException);

    (repo as any).__setCurrent(
      makeTx({ type: 'EXPENSE', status: 'DRAFT', reference_type: 'PURCHASE', reference_code: 'PO-TEST-01' }),
    );
    orders.findOne.mockResolvedValue(null);
    await expect(service.updateTransaction(1, { status: 'COMPLETED' })).rejects.toThrow(BadRequestException);
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('accounts an approved SALES receipt through the account action', async () => {
    (repo as any).__setCurrent(
      makeTx({ type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-TEST-02' }),
    );
    orders.findOne.mockResolvedValue({ id: 98, order_code: 'SO-TEST-02', status: SalesOrderStatus.COMPLETED });
    const result: any = await service.accountTransaction(1, { accounting_invoice_code: 'HD-TEST-01', accounting_note: 'Ghi chú test' });
    expect(repo.update).toHaveBeenCalledWith(1, expect.objectContaining({
      is_accounting: true,
      accounting_invoice_code: 'HD-TEST-01',
    }));
    expect(result.is_accounting).toBe(true);
  });

  it('accounts an approved payment linked to a COMPLETED PO through the account action', async () => {
    (repo as any).__setCurrent(
      makeTx({ type: 'EXPENSE', status: 'COMPLETED', reference_type: 'PURCHASE', reference_code: 'PO-TEST-02' }),
    );
    purchasing.getPOByCode.mockResolvedValue({ id: 7, code: 'PO-TEST-02', status: 'COMPLETED' });
    await service.accountTransaction(1, { accounting_invoice_code: 'HD-TEST-02', accounting_note: '' });
    expect(repo.update).toHaveBeenCalledWith(1, expect.objectContaining({ is_accounting: true }));
  });

  it('still rejects a general update changing the amount of an approved SALES receipt', async () => {
    (repo as any).__setCurrent(
      makeTx({ type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-TEST-03' }),
    );
    orders.findOne.mockResolvedValue({ id: 97, order_code: 'SO-TEST-03', status: SalesOrderStatus.COMPLETED });
    await expect(service.updateTransaction(1, { amount: 1 })).rejects.toThrow(BadRequestException);
    await expect(service.updateTransaction(1, { is_accounting: true, accounting_invoice_code: 'HD-TEST-03' }))
      .rejects.toThrow(BadRequestException);
    expect(repo.update).not.toHaveBeenCalled();
  });

  it('rejects the account action on an already accounted transaction', async () => {
    (repo as any).__setCurrent(
      makeTx({ type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES', reference_code: 'SO-TEST-04', is_accounting: true }),
    );
    await expect(service.accountTransaction(1, { accounting_invoice_code: 'HD-TEST-04', accounting_note: '' }))
      .rejects.toThrow(BadRequestException);
    expect(repo.update).not.toHaveBeenCalled();
  });

});
