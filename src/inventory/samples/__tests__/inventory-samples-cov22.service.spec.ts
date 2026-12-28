jest.mock('../../inventory-lock.helper', () => require('../../__tests__/mock-warehouse-locks').mockWarehouseLockQueries());

jest.mock('sanitize-html', () =>
  jest.fn((html: string) =>
    typeof html === 'string' ? html.replace(/<[^>]+>/g, '').trim() : '',
  ),
);

import { BadRequestException } from '@nestjs/common';
import { InventorySamplesService } from '../inventory-samples.service';
import { SampleTransactionStatus, SampleTransactionType } from '../sample-transaction.entity';

describe('InventorySamplesService (COV22)', () => {
  let service: InventorySamplesService;
  let txStore: Map<number, any>;
  let itemsStore: any[];
  let nextTxId: number;
  let nextItemId: number;
  let txRepo: any;
  let itemRepo: any;
  let stockRepo: any;
  let inventoryService: any;

  beforeEach(() => {
    txStore = new Map();
    itemsStore = [];
    nextTxId = 1;
    nextItemId = 1;

    txRepo = {
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (tx: any) => {
        if (!tx.id) tx.id = nextTxId++;
        txStore.set(tx.id, { ...tx });
        return tx;
      }),
      findOne: jest.fn(async ({ where }: any) => {
        const tx = txStore.get(where.id);
        if (!tx) return null;
        return {
          ...tx,
          items: itemsStore.filter((i) => i.transaction_id === tx.id),
        };
      }),
      find: jest.fn(async () => Array.from(txStore.values())),
      delete: jest.fn(async (id: number) => {
        txStore.delete(id);
        return { affected: 1 };
      }),
    };

    itemRepo = {
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn(async (item: any) => {
        const saved = { id: nextItemId++, ...item };
        itemsStore.push(saved);
        return saved;
      }),
      delete: jest.fn(async ({ transaction_id }: any) => {
        itemsStore = itemsStore.filter((i) => i.transaction_id !== transaction_id);
        return { affected: 1 };
      }),
    };

    stockRepo = {
      find: jest.fn().mockResolvedValue([]),
    };

    inventoryService = {
      adjustStock: jest.fn().mockResolvedValue({ success: true }),
    };

    service = new InventorySamplesService(txRepo, itemRepo, stockRepo, inventoryService);
  });

  describe('createTransaction', () => {
    it('throws BadRequestException when items is missing or empty', async () => {
      await expect(
        service.createTransaction({ type: SampleTransactionType.EXPORT, items: [] }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createTransaction({ type: SampleTransactionType.IMPORT, items: undefined as any }),
      ).rejects.toThrow(BadRequestException);
    });

    it('creates DRAFT EXPORT/IMPORT transactions with prefixes, default deposit 0, and optional manager/code', async () => {
      const tx1 = await service.createTransaction({
        type: SampleTransactionType.EXPORT,
        customer_id: 1,
        receiver_name: 'Khách hàng Test 01',
        receiver_phone: '0900000001',
        receiver_address: 'Số 1 Đường Demo',
        items: [{ product_id: 101, quantity: 3, note: 'Mẫu 01' }],
      });
      expect(tx1?.code).toMatch(/^XHM-/);
      expect(tx1?.status).toBe(SampleTransactionStatus.DRAFT);
      expect(tx1?.deposit_amount).toBe(0);
      expect(tx1?.items).toHaveLength(1);

      const managerTxRepo = { ...txRepo };
      const managerItemRepo = { ...itemRepo };
      const manager = {
        getRepository: jest.fn((entity: any) =>
          entity.name === 'SampleTransaction' ? managerTxRepo : managerItemRepo,
        ),
      } as any;

      const tx2 = await service.createTransaction(
        {
          type: SampleTransactionType.IMPORT,
          deposit_amount: 150000,
          items: [{ product_id: 102, quantity: 2 }],
        },
        { manager, code: 'NHM-TEST-02' },
      );
      expect(tx2?.code).toBe('NHM-TEST-02');
      expect(tx2?.deposit_amount).toBe(150000);
      expect(manager.getRepository).toHaveBeenCalled();

      const tx3 = await service.createTransaction({
        type: SampleTransactionType.IMPORT,
        items: [{ product_id: 103, quantity: 1 }],
      });
      expect(tx3?.code).toMatch(/^NHM-/);
    });

    // BUG: createTransaction does not reject item quantity <= 0 (0 or negative), allowing zero/negative sample stock movements
    it.skip('BUG: should reject item quantity <= 0 in createTransaction', async () => {
      await expect(
        service.createTransaction({
          type: SampleTransactionType.EXPORT,
          items: [{ product_id: 101, quantity: 0 }],
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createTransaction({
          type: SampleTransactionType.EXPORT,
          items: [{ product_id: 101, quantity: -2 }],
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('updateTransaction', () => {
    it('throws BadRequestException when missing, not DRAFT, or items is empty', async () => {
      await expect(service.updateTransaction(999, { note: 'x' })).rejects.toThrow(BadRequestException);

      txStore.set(10, { id: 10, code: 'XHM-10', status: SampleTransactionStatus.COMPLETED });
      await expect(service.updateTransaction(10, { note: 'x' })).rejects.toThrow(BadRequestException);

      txStore.set(11, { id: 11, code: 'XHM-11', status: SampleTransactionStatus.CANCELLED });
      await expect(service.updateTransaction(11, { note: 'x' })).rejects.toThrow(BadRequestException);

      const draft = await service.createTransaction({
        type: SampleTransactionType.EXPORT,
        items: [{ product_id: 1, quantity: 1 }],
      });
      await expect(service.updateTransaction(draft!.id, { items: [] })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('updates scalar fields without touching items when items is omitted', async () => {
      const draft = await service.createTransaction({
        type: SampleTransactionType.EXPORT,
        items: [{ product_id: 5, quantity: 2 }],
      });

      const updated = await service.updateTransaction(draft!.id, {
        type: SampleTransactionType.IMPORT,
        reference_type: 'SO',
        reference_id: 99,
        customer_id: 7,
        deposit_amount: 50000,
        note: 'Cập nhật ghi chú',
        receiver_name: 'Khách hàng Test 02',
        receiver_phone: '0900000002',
        receiver_address: 'Địa chỉ Demo',
      });

      expect(itemRepo.delete).not.toHaveBeenCalled();
      expect(updated?.type).toBe(SampleTransactionType.IMPORT);
      expect(updated?.reference_type).toBe('SO');
      expect(updated?.reference_id).toBe(99);
      expect(updated?.customer_id).toBe(7);
      expect(updated?.deposit_amount).toBe(50000);
      expect(updated?.receiver_name).toBe('Khách hàng Test 02');
      expect(updated?.items).toHaveLength(1);
    });

    it('replaces items when new items array is provided', async () => {
      const draft = await service.createTransaction({
        type: SampleTransactionType.EXPORT,
        items: [{ product_id: 5, quantity: 2 }],
      });

      const updated = await service.updateTransaction(draft!.id, {
        items: [
          { product_id: 8, quantity: 4, note: 'Mới' },
          { product_id: 9, quantity: 1 },
        ],
      });

      expect(itemRepo.delete).toHaveBeenCalledWith({ transaction_id: draft!.id });
      expect(updated?.items.map((i: any) => i.product_id)).toEqual([8, 9]);
    });
  });

  describe('getTransactions, getTransaction, getSampleStocks', () => {
    it('fetches ordered transactions, single transaction (with optional manager), and sample stocks', async () => {
      const draft = await service.createTransaction({
        type: SampleTransactionType.EXPORT,
        items: [{ product_id: 1, quantity: 1 }],
      });

      const mockRows = [{ id: draft!.id, code: draft!.code }];
      const qb: any = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue(mockRows),
      };
      txRepo.createQueryBuilder = jest.fn().mockReturnValue(qb);

      const txRes = await service.getTransactions();
      expect(txRepo.createQueryBuilder).toHaveBeenCalledWith('tx');
      expect(qb.orderBy).toHaveBeenCalledWith('tx.created_at', 'DESC');
      expect(qb.addOrderBy).toHaveBeenCalledWith('tx.id', 'DESC');
      expect(qb.take).toHaveBeenCalledWith(501);
      expect(txRes).toEqual({ items: mockRows, truncated: false, limit: 500 });

      const found = await service.getTransaction(draft!.id);
      expect(found?.id).toBe(draft!.id);
      await expect(service.getTransaction(9999)).resolves.toBeNull();

      const customManager = { getRepository: jest.fn(() => txRepo) } as any;
      await service.getTransaction(draft!.id, customManager);
      expect(customManager.getRepository).toHaveBeenCalled();

      stockRepo.find.mockResolvedValueOnce([{ id: 1, warehouse_code: 'KHO_MAU', quantity: 10 }]);
      const stocks = await service.getSampleStocks();
      expect(stockRepo.find).toHaveBeenCalledWith({
        where: { warehouse_code: 'KHO_MAU', item_type: 'PRODUCT' },
        relations: [],
      });
      expect(stocks).toHaveLength(1);
    });
  });

  describe('confirmTransaction & deleteTransaction', () => {
    it('rejects missing or non-DRAFT confirmTransaction without adjusting stock', async () => {
      await expect(service.confirmTransaction(999)).rejects.toThrow(BadRequestException);

      txStore.set(20, { id: 20, code: 'XHM-20', status: SampleTransactionStatus.COMPLETED });
      await expect(service.confirmTransaction(20)).rejects.toThrow(BadRequestException);
      expect(inventoryService.adjustStock).not.toHaveBeenCalled();
    });

    it('confirms DRAFT transaction using fallback note and optional EntityManager', async () => {
      const draft = await service.createTransaction({
        type: SampleTransactionType.IMPORT,
        items: [{ product_id: 30, quantity: 6 }],
      });

      const customManager = { getRepository: jest.fn(() => txRepo) } as any;
      const res = await service.confirmTransaction(draft!.id, customManager);

      expect(inventoryService.adjustStock).toHaveBeenCalledWith(
        SampleTransactionType.IMPORT,
        'PRODUCT',
        30,
        6,
        draft!.code,
        `Phiếu hàng mẫu ${draft!.code}`,
        'KHO_MAU',
        'System',
        customManager,
      );
      expect(res.transaction.status).toBe(SampleTransactionStatus.COMPLETED);
    });

    it('rejects deleting missing or COMPLETED transaction, and deletes DRAFT/CANCELLED transactions', async () => {
      await expect(service.deleteTransaction(999)).rejects.toThrow(BadRequestException);

      txStore.set(30, { id: 30, code: 'XHM-30', status: SampleTransactionStatus.COMPLETED });
      await expect(service.deleteTransaction(30)).rejects.toThrow(BadRequestException);

      txStore.set(31, { id: 31, code: 'XHM-31', status: SampleTransactionStatus.DRAFT });
      await expect(service.deleteTransaction(31)).resolves.toMatchObject({ success: true });
      expect(txStore.has(31)).toBe(false);

      txStore.set(32, { id: 32, code: 'XHM-32', status: SampleTransactionStatus.CANCELLED });
      await expect(service.deleteTransaction(32)).resolves.toMatchObject({ success: true });
      expect(txStore.has(32)).toBe(false);
    });
  });
});
