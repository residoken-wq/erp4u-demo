import { FinanceService } from '../finance.service';
import { Transaction } from '../transaction.entity';
import { Supplier } from '../../suppliers/supplier.entity';

describe('FinanceService — lock order supplier before purchase orders', () => {
  it('locks the supplier before the PO when applying supplier credit', async () => {
    const calls: string[] = [];
    const supplierRepo = {
      findOne: jest.fn(async ({ lock }: any) => {
        calls.push(lock ? 'supplier:lock' : 'supplier:read');
        return { id: 1, name: 'NCC Test 01', debt: 500, credit_balance: 200 };
      }),
    };
    const transactionRepo = { findOne: jest.fn(async () => null) };
    const manager = {
      getRepository: (entity: any) => (entity === Supplier ? supplierRepo : entity === Transaction ? transactionRepo : undefined),
    };
    const purchasingService = {
      lockPaymentOrder: jest.fn(async () => {
        calls.push('po:lock');
        return null;
      }),
    };
    const service: FinanceService = Object.assign(Object.create(FinanceService.prototype), {
      transRepo: { manager: { transaction: (work: any) => work(manager) } },
      purchasingService,
    });

    await expect(
      service.postSupplierBalanceEntry(
        1,
        { amount: 100, document: 'CT-TEST-01', request_key: 'req-test-01', po_id: 9 },
        { id: 1, username: 'tester' },
        true,
      ),
    ).rejects.toThrow('PO hoặc số dư tín dụng không hợp lệ');
    expect(calls).toEqual(['supplier:lock', 'po:lock']);
    expect(purchasingService.lockPaymentOrder).toHaveBeenCalledWith({ id: 9 }, manager);
  });

  it('locks the transaction supplier before PO rows when a purchase payment is modified', async () => {
    const calls: string[] = [];
    const manager: any = {
      getRepository: () => ({
        findOne: jest.fn(async () => null),
        find: jest.fn(async () => []),
      }),
    };
    const service: any = Object.assign(Object.create(FinanceService.prototype), {
      orderRepo: manager.getRepository(),
      suppliersService: {
        lockSuppliers: jest.fn(async (ids: any[]) => {
          calls.push('supplier:lock:' + ids.filter(Boolean).join(','));
        }),
      },
      purchasingService: {
        lockPaymentOrders: jest.fn(async () => {
          calls.push('po:lock');
          return { byRef: new Map(), locked: new Map() };
        }),
      },
    });

    await service.assertTransactionWritable(
      { id: 5, type: 'EXPENSE', status: 'DRAFT', supplier_id: 3, reference_type: 'PURCHASE', allocations: [{ po_id: 11, amount: 10 }] },
      undefined,
      manager,
    );
    expect(calls).toEqual(['supplier:lock:3', 'po:lock']);
  });
});
