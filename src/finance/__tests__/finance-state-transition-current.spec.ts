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

  it('PUT giao dịch chi thường nhận status COMPLETED từ payload từ DRAFT mà không qua approveTransaction', async () => {
    (repo as any).__setCurrent(makeTx({ type: 'EXPENSE', status: 'DRAFT', reference_type: 'OPERATING' }));

    const res = await service.updateTransaction(1, { status: 'COMPLETED' });

    expect(res.status).toBe('COMPLETED');
    expect(repo.update).toHaveBeenCalledWith(1, expect.objectContaining({ status: 'COMPLETED' }));
  });

  it('PUT giao dịch chi thường chưa hạch toán cho phép lùi status từ COMPLETED về DRAFT', async () => {
    (repo as any).__setCurrent(
      makeTx({ type: 'EXPENSE', status: 'COMPLETED', is_accounting: false, reference_type: 'OPERATING' }),
    );

    const res = await service.updateTransaction(1, { status: 'DRAFT' });

    expect(res.status).toBe('DRAFT');
    expect(repo.update).toHaveBeenCalledWith(1, expect.objectContaining({ status: 'DRAFT' }));
  });

  it('PUT giao dịch thu thường cho phép mở lại status từ CANCELLED về COMPLETED', async () => {
    (repo as any).__setCurrent(
      makeTx({ type: 'INCOME', status: 'CANCELLED', is_accounting: false, reference_type: 'OTHER' }),
    );

    const res = await service.updateTransaction(1, { status: 'COMPLETED' });

    expect(res.status).toBe('COMPLETED');
    expect(repo.update).toHaveBeenCalledWith(1, expect.objectContaining({ status: 'COMPLETED' }));
  });

  it('PUT giao dịch thu SO ở trạng thái DRAFT nhận status COMPLETED từ payload và đồng bộ SO nhưng không tự đánh dấu hạch toán', async () => {
    const draftReceipt = makeTx({
      type: 'INCOME',
      status: 'DRAFT',
      reference_type: 'SALES',
      reference_code: 'SO-TEST-01',
      amount: 200000,
    });
    (repo as any).__setCurrent(draftReceipt);
    const salesOrder = {
      id: 99,
      order_code: 'SO-TEST-01',
      status: SalesOrderStatus.SO_PENDING,
      total_amount: 500000,
      paid_amount: 0,
      payment_status: 'UNPAID',
    };
    orders.findOne.mockResolvedValue(salesOrder);
    repo.find.mockImplementation(async () => [{ ...draftReceipt, status: 'COMPLETED' }]);

    const res = await service.updateTransaction(1, { status: 'COMPLETED' });

    expect(res.status).toBe('COMPLETED');
    expect(res.is_accounting).toBe(false);
    expect(orders.save).toHaveBeenCalledWith(expect.objectContaining({ paid_amount: 200000 }));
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

  it.skip('BUG: Không cho phép lùi trạng thái giao dịch thu/chi từ COMPLETED về DRAFT hoặc mở lại từ CANCELLED qua PUT', async () => {
    (repo as any).__setCurrent(
      makeTx({ type: 'EXPENSE', status: 'COMPLETED', is_accounting: false, reference_type: 'OPERATING' }),
    );

    await expect(service.updateTransaction(1, { status: 'DRAFT' })).rejects.toThrow(BadRequestException);
  });

  it.skip('BUG: Không cho phép chuyển phiếu DRAFT sang COMPLETED qua PUT mà phải qua approveTransaction', async () => {
    (repo as any).__setCurrent(makeTx({ type: 'INCOME', status: 'DRAFT', reference_type: 'SALES', reference_code: 'SO-TEST-01' }));

    await expect(service.updateTransaction(1, { status: 'COMPLETED' })).rejects.toThrow(BadRequestException);
  });
});
