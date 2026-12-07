import { BadRequestException } from '@nestjs/common';
import { InventorySamplesService } from '../inventory-samples.service';
import { SampleTransactionStatus, SampleTransactionType } from '../sample-transaction.entity';

describe('InventorySamplesService', () => {
  let service: InventorySamplesService;
  let txStore: Map<number, any>;
  let itemsStore: any[];
  let nextTxId: number;
  let nextItemId: number;
  let mockTxRepo: any;
  let mockItemRepo: any;
  let mockStockRepo: any;
  let mockInventoryService: any;

  beforeEach(() => {
    txStore = new Map();
    itemsStore = [];
    nextTxId = 1;
    nextItemId = 1;

    mockTxRepo = {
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

    mockItemRepo = {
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

    mockStockRepo = {
      find: jest.fn().mockResolvedValue([]),
    };

    mockInventoryService = {
      adjustStock: jest.fn().mockResolvedValue({ success: true }),
    };

    service = new InventorySamplesService(
      mockTxRepo,
      mockItemRepo,
      mockStockRepo,
      mockInventoryService,
    );
  });

  describe('createTransaction', () => {
    it('throws BadRequestException when items array is empty', async () => {
      await expect(
        service.createTransaction({
          type: SampleTransactionType.EXPORT,
          items: [],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('creates DRAFT transaction with XHM/NHM prefix, default deposit 0, and saves items', async () => {
      const created = await service.createTransaction({
        type: SampleTransactionType.EXPORT,
        customer_id: 1,
        receiver_name: 'Khách hàng Test 01',
        receiver_phone: '0900000001',
        items: [{ product_id: 10, quantity: 3, note: 'Mẫu áo' }],
      });

      expect(created?.code).toMatch(/^XHM-/);
      expect(created?.status).toBe(SampleTransactionStatus.DRAFT);
      expect(created?.deposit_amount).toBe(0);
      expect(created?.items).toHaveLength(1);
      expect(created?.items[0]).toMatchObject({ product_id: 10, quantity: 3 });
    });

    it('uses provided options.code and NHM prefix fallback for IMPORT', async () => {
      const created = await service.createTransaction(
        {
          type: SampleTransactionType.IMPORT,
          deposit_amount: 250000,
          items: [{ product_id: 11, quantity: 2 }],
        },
        {
          manager: {
            getRepository: jest.fn((entity: any) =>
              entity.name === 'SampleTransaction' ? mockTxRepo : mockItemRepo,
            ),
          } as any,
          code: 'NHM-CUSTOM-01',
        },
      );

      expect(created?.code).toBe('NHM-CUSTOM-01');
      expect(created?.deposit_amount).toBe(250000);
    });
  });

  describe('updateTransaction', () => {
    it('throws when transaction does not exist or is not DRAFT', async () => {
      await expect(service.updateTransaction(999, { note: 'x' })).rejects.toThrow(
        BadRequestException,
      );

      txStore.set(5, { id: 5, code: 'XHM-5', status: SampleTransactionStatus.COMPLETED });
      await expect(service.updateTransaction(5, { note: 'x' })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rejects empty items array when updating a DRAFT transaction', async () => {
      const tx = await service.createTransaction({
        type: SampleTransactionType.EXPORT,
        items: [{ product_id: 1, quantity: 1 }],
      });

      await expect(service.updateTransaction(tx!.id, { items: [] })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('updates fields and replaces items on DRAFT transaction', async () => {
      const tx = await service.createTransaction({
        type: SampleTransactionType.EXPORT,
        deposit_amount: 100000,
        items: [{ product_id: 1, quantity: 2 }],
      });

      const updated = await service.updateTransaction(tx!.id, {
        deposit_amount: 0,
        note: 'Cập nhật mẫu test',
        items: [
          { product_id: 2, quantity: 5 },
          { product_id: 3, quantity: 1 },
        ],
      });

      expect(updated?.deposit_amount).toBe(0);
      expect(updated?.note).toBe('Cập nhật mẫu test');
      expect(updated?.items).toHaveLength(2);
      expect(updated?.items.map((i: any) => i.product_id)).toEqual([2, 3]);
    });
  });

  describe('confirmTransaction', () => {
    it('throws when transaction is missing or already processed without calling adjustStock', async () => {
      await expect(service.confirmTransaction(999)).rejects.toThrow(BadRequestException);

      txStore.set(7, { id: 7, code: 'XHM-7', status: SampleTransactionStatus.COMPLETED });
      await expect(service.confirmTransaction(7)).rejects.toThrow(BadRequestException);
      expect(mockInventoryService.adjustStock).not.toHaveBeenCalled();
    });

    it('adjusts stock in KHO_MAU for each item and transitions status to COMPLETED', async () => {
      const tx = await service.createTransaction({
        type: SampleTransactionType.EXPORT,
        note: 'Xuất mẫu test',
        items: [
          { product_id: 10, quantity: 2 },
          { product_id: 20, quantity: 4 },
        ],
      });

      const res = await service.confirmTransaction(tx!.id);

      expect(mockInventoryService.adjustStock).toHaveBeenCalledTimes(2);
      expect(mockInventoryService.adjustStock).toHaveBeenNthCalledWith(
        1,
        SampleTransactionType.EXPORT,
        'PRODUCT',
        10,
        2,
        tx!.code,
        'Xuất mẫu test',
        'KHO_MAU',
        'System',
        undefined,
      );
      expect(mockInventoryService.adjustStock).toHaveBeenNthCalledWith(
        2,
        SampleTransactionType.EXPORT,
        'PRODUCT',
        20,
        4,
        tx!.code,
        'Xuất mẫu test',
        'KHO_MAU',
        'System',
        undefined,
      );
      expect(res.transaction.status).toBe(SampleTransactionStatus.COMPLETED);
    });
  });

  describe('deleteTransaction', () => {
    it('throws when transaction is missing or COMPLETED, and deletes DRAFT transaction', async () => {
      await expect(service.deleteTransaction(999)).rejects.toThrow(BadRequestException);

      txStore.set(8, { id: 8, code: 'NHM-8', status: SampleTransactionStatus.COMPLETED });
      await expect(service.deleteTransaction(8)).rejects.toThrow(BadRequestException);

      txStore.set(9, { id: 9, code: 'NHM-9', status: SampleTransactionStatus.DRAFT });
      const res = await service.deleteTransaction(9);
      expect(res.success).toBe(true);
      expect(txStore.has(9)).toBe(false);
    });
  });
});
