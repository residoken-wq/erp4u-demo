jest.mock('../inventory-lock.helper', () => require('./mock-warehouse-locks').mockWarehouseLockQueries());

jest.mock('sanitize-html', () => jest.fn((s: string) => s));

import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { CreateInventoryDto } from '../create-inventory.dto';
import { ConvertBtpDto, TransferInventoryDto } from '../dto/transfer-inventory.dto';
import { InventoryController } from '../inventory.controller';
import { InventoryService } from '../inventory.service';
import { InventoryStock } from '../inventory-stock.entity';
import { StockHistory } from '../stock-history.entity';
import { Product } from '../../products/product.entity';
import { Material } from '../../materials/material.entity';
import { Warehouse } from '../entities/warehouse.entity';
import { GoodsReceipt, GoodsReceiptStatus } from '../entities/goods-receipt.entity';
import { GoodsReceiptItem } from '../entities/goods-receipt-item.entity';
import { GoodsIssue, GoodsIssueStatus } from '../entities/goods-issue.entity';
import { GoodsIssueItem } from '../entities/goods-issue-item.entity';
import { InventorySamplesService } from '../samples/inventory-samples.service';
import {
  SampleTransaction,
  SampleTransactionStatus,
  SampleTransactionType,
} from '../samples/sample-transaction.entity';

describe('FIX-INV1: Inventory input guards & SampleTransaction transaction/locking', () => {
  describe('DTO ValidationPipe guards (CreateInventoryDto, TransferInventoryDto, ConvertBtpDto)', () => {
    const pipe = new ValidationPipe();

    it.each([0, -1, -0.5, NaN, Infinity, -Infinity, 'abc', null, undefined])(
      'CreateInventoryDto rejects invalid quantity %p with 400 Vietnamese message',
      async (badQty) => {
        await expect(
          pipe.transform(
            {
              type: 'IMPORT',
              itemType: 'PRODUCT',
              itemId: 1,
              warehouse: 'KHO_TP',
              quantity: badQty,
            },
            { type: 'body', metatype: CreateInventoryDto },
          ),
        ).rejects.toMatchObject({
          status: 400,
          response: {
            message: expect.arrayContaining([expect.stringMatching(/Số lượng/)]),
          },
        });
      },
    );

    it('CreateInventoryDto accepts positive finite quantity', async () => {
      const dto = await pipe.transform(
        {
          type: 'EXPORT',
          itemType: 'PRODUCT',
          itemId: 1,
          warehouse: 'KHO_TP',
          quantity: 2.5,
        },
        { type: 'body', metatype: CreateInventoryDto },
      );
      expect(dto.quantity).toBe(2.5);
    });

    it.each([0, -10, NaN, Infinity, '5', null, undefined])(
      'TransferInventoryDto rejects invalid quantity %p with 400 Vietnamese message',
      async (badQty) => {
        await expect(
          pipe.transform(
            {
              itemType: 'PRODUCT',
              itemId: 1,
              quantity: badQty,
              fromWh: 'KHO_BTP',
              toWh: 'KHO_TP',
            },
            { type: 'body', metatype: TransferInventoryDto },
          ),
        ).rejects.toMatchObject({
          status: 400,
          response: {
            message: expect.arrayContaining([expect.stringMatching(/Số lượng/)]),
          },
        });
      },
    );

    it.each([0, -2, NaN, Infinity])(
      'ConvertBtpDto rejects invalid quantity %p with 400 Vietnamese message',
      async (badQty) => {
        await expect(
          pipe.transform(
            {
              sourceSku: 'SP-A-M',
              targetSku: 'SP-A-L',
              quantity: badQty,
            },
            { type: 'body', metatype: ConvertBtpDto },
          ),
        ).rejects.toMatchObject({
          status: 400,
          response: {
            message: expect.arrayContaining([expect.stringMatching(/Số lượng/)]),
          },
        });
      },
    );
  });

  describe('InventoryController direct input guards', () => {
    it('rejects non-positive/NaN quantities in adjust and transfer and blocks same-warehouse transfer', async () => {
      const inventoryService = {
        adjustStock: jest.fn(),
        transferStock: jest.fn(),
      };
      const controller = new InventoryController(inventoryService as any);

      for (const badQty of [0, -5, NaN, Infinity, null, '']) {
        await expect(
          controller.adjust(
            {
              type: 'EXPORT',
              itemType: 'PRODUCT',
              itemId: 1,
              warehouse: 'KHO_TP',
              quantity: badQty as any,
            },
            { user: { username: 'tester' } },
          ),
        ).rejects.toThrow(BadRequestException);

        await expect(
          controller.transfer(
            {
              itemType: 'PRODUCT',
              itemId: 1,
              quantity: badQty as any,
              fromWh: 'KHO_BTP',
              toWh: 'KHO_TP',
            },
            { user: { username: 'tester' } },
          ),
        ).rejects.toThrow(BadRequestException);
      }

      await expect(
        controller.transfer(
          {
            itemType: 'PRODUCT',
            itemId: 1,
            quantity: 5,
            fromWh: 'KHO_TP',
            toWh: ' KHO_TP ',
          },
          { user: { username: 'tester' } },
        ),
      ).rejects.toThrow('Kho đi và kho đến phải khác nhau');

      expect(inventoryService.adjustStock).not.toHaveBeenCalled();
      expect(inventoryService.transferStock).not.toHaveBeenCalled();
    });
  });

  describe('InventoryService input guards across adjustStock, transferStock, convertBtp, receipts, issues', () => {
    function createService() {
      const stockRepo: any = {
        findOne: jest.fn().mockResolvedValue(null),
        find: jest.fn().mockResolvedValue([]),
        create: jest.fn((d: any) => d),
        save: jest.fn(async (d: any) => d),
      };
      const productRepo: any = {
        findOne: jest.fn().mockResolvedValue({ id: 1, sku: 'SP-01', quantity_in_stock: 0 }),
        update: jest.fn().mockResolvedValue({ affected: 1 }),
      };
      const materialRepo: any = {
        findOne: jest.fn().mockResolvedValue({ id: 2, code: 'NPL-01', quantity_in_stock: 0 }),
        update: jest.fn().mockResolvedValue({ affected: 1 }),
      };
      const historyRepo: any = {
        create: jest.fn((d: any) => d),
        save: jest.fn(async (d: any) => d),
      };
      const receiptRepo: any = {
        findOne: jest.fn().mockResolvedValue({
          id: 10,
          code: 'PNK-10',
          status: GoodsReceiptStatus.DRAFT,
          items: [{ id: 100, material_id: 2, quantity: 5 }],
        }),
        create: jest.fn((d: any) => d),
        save: jest.fn(async (d: any) => d),
      };
      const receiptItemRepo: any = {
        create: jest.fn((d: any) => d),
        save: jest.fn(async (d: any) => d),
      };
      const goodsIssueRepo: any = {
        findOne: jest.fn().mockResolvedValue({
          id: 20,
          code: 'PXK-20',
          status: GoodsIssueStatus.DRAFT,
          pfo_id: null,
          po_id: null,
          items: [],
        }),
        create: jest.fn((d: any) => d),
        save: jest.fn(async (d: any) => d),
      };
      const giItemRepo: any = {
        create: jest.fn((d: any) => d),
        save: jest.fn(async (d: any) => d),
        remove: jest.fn(),
      };

      const service: InventoryService = Object.assign(Object.create(InventoryService.prototype), {
        stockRepo,
        productRepo,
        materialRepo,
        historyRepo,
        receiptRepo,
        receiptItemRepo,
        goodsIssueRepo,
        giItemRepo,
      });
      return { service, stockRepo, historyRepo, receiptRepo, goodsIssueRepo };
    }

    it.each([-1, -10, NaN, Infinity, null, undefined, ''])(
      'adjustStock rejects invalid quantity %p for IMPORT and EXPORT',
      async (badQty) => {
        const { service, stockRepo } = createService();
        await expect(
          service.adjustStock('IMPORT', 'PRODUCT', 1, badQty as any, 'REF', 'note', 'KHO_TP'),
        ).rejects.toThrow(BadRequestException);
        await expect(
          service.adjustStock('EXPORT', 'PRODUCT', 1, badQty as any, 'REF', 'note', 'KHO_TP'),
        ).rejects.toThrow(BadRequestException);
        expect(stockRepo.save).not.toHaveBeenCalled();
      },
    );

    it('adjustStock allows 0 for OPENING but rejects negative/NaN', async () => {
      const { service } = createService();
      await expect(
        service.adjustStock('OPENING', 'PRODUCT', 1, 0, 'OPEN-1', 'Tồn đầu kỳ 0', 'KHO_TP'),
      ).resolves.toMatchObject({ type: 'OPENING', quantity: 0, balance_after: 0 });
      await expect(
        service.adjustStock('OPENING', 'PRODUCT', 1, -1, 'OPEN-2', 'Âm', 'KHO_TP'),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.adjustStock('OPENING', 'PRODUCT', 1, NaN, 'OPEN-3', 'NaN', 'KHO_TP'),
      ).rejects.toThrow(BadRequestException);
    });

    it('transferStock rejects same warehouse (including whitespace) and invalid quantities', async () => {
      const { service, stockRepo } = createService();
      await expect(
        service.transferStock('PRODUCT', 1, 5, 'KHO_TP', ' KHO_TP ', 'test'),
      ).rejects.toThrow('Kho đi và kho đến phải khác nhau');
      await expect(
        service.transferStock('PRODUCT', 1, 0, 'KHO_BTP', 'KHO_TP', 'test'),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.transferStock('PRODUCT', 1, -3, 'KHO_BTP', 'KHO_TP', 'test'),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.transferStock('PRODUCT', 1, NaN, 'KHO_BTP', 'KHO_TP', 'test'),
      ).rejects.toThrow(BadRequestException);
      expect(stockRepo.save).not.toHaveBeenCalled();
    });

    it('convertBtp rejects NaN and Infinity in addition to <= 0', async () => {
      const { service } = createService();
      await expect(service.convertBtp('SP-A', 'SP-B', NaN)).rejects.toThrow(BadRequestException);
      await expect(service.convertBtp('SP-A', 'SP-B', Infinity)).rejects.toThrow(BadRequestException);
    });

    it('createDraftReceipt, confirmReceipt, createGoodsIssue, updateGoodsIssue reject <= 0 or NaN quantities', async () => {
      const { service, receiptRepo, goodsIssueRepo } = createService();

      await expect(
        service.createDraftReceipt({ items: [{ material_id: 2, quantity: 0 }] }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.createDraftReceipt({ items: [{ material_id: 2, quantity: -2 }] }),
      ).rejects.toThrow(BadRequestException);
      expect(receiptRepo.save).not.toHaveBeenCalled();

      await expect(
        service.confirmReceipt(10, { items: [{ id: 100, quantity: 0 }] }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.confirmReceipt(10, { items: [{ id: 100, quantity: -1 }] }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createGoodsIssue({ items: [{ material_id: 2, quantity: 0 }] }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.createGoodsIssue({ items: [{ material_id: 2, quantity: NaN }] }),
      ).rejects.toThrow(BadRequestException);
      expect(goodsIssueRepo.save).not.toHaveBeenCalled();

      await expect(
        service.updateGoodsIssue(20, { items: [{ material_id: 2, quantity: -5 }] }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('InventorySamplesService transaction, pessimistic lock, idempotency & rollback', () => {
    function createTransactionalSamplesHarness(seed?: {
      type?: SampleTransactionType;
      items?: Array<{ id: number; product_id: number; quantity: number }>;
      stocks?: Array<{ warehouse_code: string; item_type: 'PRODUCT'; item_id: number; quantity: number }>;
      failOnProductId?: number;
    }) {
      let persistedTx = {
        id: 1,
        code: 'XHM-FIX-01',
        type: seed?.type ?? SampleTransactionType.EXPORT,
        status: SampleTransactionStatus.DRAFT,
        note: 'Phiếu mẫu kiểm thử',
        items: (seed?.items ?? [{ id: 11, product_id: 101, quantity: 3 }]).map((it) => ({ ...it })),
      };
      let persistedStocks = (seed?.stocks ?? [
        { warehouse_code: 'KHO_MAU', item_type: 'PRODUCT' as const, item_id: 101, quantity: 10 },
      ]).map((s) => ({ ...s }));
      const persistedProducts = [
        { id: 101, sku: 'SP-MAU-101', quantity_in_stock: 0 },
        { id: 102, sku: 'SP-MAU-102', quantity_in_stock: 0 },
      ];
      const persistedHistories: any[] = [];
      const lockEvents: string[] = [];

      // Simple async mutex to simulate Postgres pessimistic_write row lock across concurrent txs
      let txChain = Promise.resolve();

      function makeTxRepos(snapshot: {
        tx: typeof persistedTx;
        stocks: typeof persistedStocks;
        histories: any[];
      }) {
        const txRepo: any = {
          findOne: jest.fn(async ({ where, lock, relations }: any) => {
            if (Number(where?.id) !== snapshot.tx.id) return null;
            if (lock?.mode === 'pessimistic_write') {
              lockEvents.push(`LOCK:SampleTransaction:${snapshot.tx.id}`);
            }
            const base: any = { ...snapshot.tx };
            if (relations?.includes('items')) {
              base.items = snapshot.tx.items.map((it) => ({ ...it }));
            }
            return base;
          }),
          save: jest.fn(async (nextTx: any) => {
            snapshot.tx = {
              ...snapshot.tx,
              ...nextTx,
              items: (nextTx.items ?? snapshot.tx.items).map((it: any) => ({ ...it })),
            };
            return snapshot.tx;
          }),
        };

        const warehouseRepo: any = {
          findOne: jest.fn(async ({ where, lock }: any) => {
            if (lock?.mode === 'pessimistic_write') {
              lockEvents.push(`LOCK:Warehouse:${where.code}`);
            }
            return { code: where.code, name: 'Kho Hàng Mẫu', is_active: true, allowed_types: ['PRODUCT'] };
          }),
        };

        const productRepo: any = {
          findOne: jest.fn(async ({ where, lock }: any) => {
            if (lock?.mode === 'pessimistic_write') {
              lockEvents.push(`LOCK:Product:${where.id}`);
            }
            return persistedProducts.find((p) => p.id === Number(where.id)) ?? null;
          }),
          update: jest.fn().mockResolvedValue({ affected: 1 }),
        };

        const stockRepo: any = {
          findOne: jest.fn(async ({ where, lock }: any) => {
            if (lock?.mode === 'pessimistic_write') {
              lockEvents.push(`LOCK:Stock:${where.warehouse_code}:${where.item_id}`);
            }
            return (
              snapshot.stocks.find(
                (s) =>
                  s.warehouse_code === where.warehouse_code &&
                  s.item_type === where.item_type &&
                  s.item_id === Number(where.item_id),
              ) ?? null
            );
          }),
          find: jest.fn(async ({ where }: any) =>
            snapshot.stocks.filter(
              (s) => s.item_type === where.item_type && s.item_id === Number(where.item_id),
            ),
          ),
          create: jest.fn((d: any) => ({ ...d })),
          save: jest.fn(async (rec: any) => {
            const existing = snapshot.stocks.find(
              (s) =>
                s.warehouse_code === rec.warehouse_code &&
                s.item_type === rec.item_type &&
                s.item_id === Number(rec.item_id),
            );
            if (existing) {
              Object.assign(existing, rec);
              return existing;
            }
            const created = { ...rec };
            snapshot.stocks.push(created);
            return created;
          }),
        };

        const historyRepo: any = {
          create: jest.fn((d: any) => ({ ...d })),
          save: jest.fn(async (d: any) => {
            const saved = { id: snapshot.histories.length + 1, ...d };
            snapshot.histories.push(saved);
            return saved;
          }),
        };

        const manager: any = {
          getRepository: jest.fn((entity: any) => {
            if (entity === SampleTransaction) return txRepo;
            if (entity === Warehouse) return warehouseRepo;
            if (entity === Product) return productRepo;
            if (entity === Material) return { findOne: jest.fn() };
            if (entity === InventoryStock) return stockRepo;
            if (entity === StockHistory) return historyRepo;
            throw new Error(`Unexpected entity ${entity?.name}`);
          }),
        };
        return manager;
      }

      const rootTxRepo: any = {
        manager: {
          transaction: jest.fn(async (cb: (m: any) => Promise<any>) => {
            const run = txChain.then(async () => {
              const snapshot = {
                tx: { ...persistedTx, items: persistedTx.items.map((it) => ({ ...it })) },
                stocks: persistedStocks.map((s) => ({ ...s })),
                histories: persistedHistories.map((h) => ({ ...h })),
              };
              const txManager = makeTxRepos(snapshot);
              const result = await cb(txManager);
              // Commit snapshot on success only
              persistedTx = snapshot.tx;
              persistedStocks = snapshot.stocks;
              persistedHistories.splice(0, persistedHistories.length, ...snapshot.histories);
              return result;
            });
            txChain = run.catch(() => undefined);
            return run;
          }),
        },
        findOne: jest.fn(),
        save: jest.fn(),
      };

      const realInventoryService: InventoryService = Object.assign(
        Object.create(InventoryService.prototype),
        {
          stockRepo: { findOne: jest.fn(), find: jest.fn() },
          productRepo: { findOne: jest.fn(), update: jest.fn() },
          materialRepo: { findOne: jest.fn(), update: jest.fn() },
          historyRepo: { create: jest.fn(), save: jest.fn() },
        },
      );
      const adjustSpy = jest.spyOn(realInventoryService, 'adjustStock').mockImplementation(
        async (type, itemType, itemId, quantity, refCode, note, warehouse, updatedBy, manager) => {
          if (seed?.failOnProductId && Number(itemId) === seed.failOnProductId) {
            throw new Error('Simulated failure on second sample line');
          }
          return InventoryService.prototype.adjustStock.call(
            realInventoryService,
            type,
            itemType,
            itemId,
            quantity,
            refCode,
            note,
            warehouse,
            updatedBy,
            manager,
          );
        },
      );

      const service = new InventorySamplesService(
        rootTxRepo,
        {} as any,
        {} as any,
        realInventoryService,
      );

      return {
        service,
        adjustSpy,
        lockEvents,
        getPersistedTx: () => persistedTx,
        getPersistedStocks: () => persistedStocks,
        getPersistedHistories: () => persistedHistories,
      };
    }

    it('rejects <= 0 and NaN quantities in createTransaction and updateTransaction', async () => {
      const service = new InventorySamplesService(
        { findOne: jest.fn(), save: jest.fn(), create: jest.fn() } as any,
        { create: jest.fn(), save: jest.fn(), delete: jest.fn() } as any,
        {} as any,
        {} as any,
      );

      for (const badQty of [0, -3, NaN, Infinity, null]) {
        await expect(
          service.createTransaction({
            type: SampleTransactionType.EXPORT,
            items: [{ product_id: 101, quantity: badQty as any }],
          }),
        ).rejects.toThrow(BadRequestException);
      }

      const txRepoMock: any = {
        findOne: jest.fn().mockResolvedValue({
          id: 5,
          code: 'XHM-5',
          status: SampleTransactionStatus.DRAFT,
          items: [{ id: 1, product_id: 101, quantity: 2 }],
        }),
        save: jest.fn(),
      };
      const serviceForUpdate = new InventorySamplesService(
        txRepoMock,
        { delete: jest.fn() } as any,
        {} as any,
        {} as any,
      );
      await expect(
        serviceForUpdate.updateTransaction(5, {
          items: [{ product_id: 101, quantity: 0 }],
        }),
      ).rejects.toThrow(BadRequestException);
      expect(txRepoMock.save).not.toHaveBeenCalled();
    });

    it('locks SampleTransaction, Warehouse, Product, Stock in order and adjusts stock only once when confirmed twice', async () => {
      const {
        service,
        adjustSpy,
        lockEvents,
        getPersistedTx,
        getPersistedStocks,
        getPersistedHistories,
      } = createTransactionalSamplesHarness({
        type: SampleTransactionType.EXPORT,
        items: [
          { id: 12, product_id: 102, quantity: 2 },
          { id: 11, product_id: 101, quantity: 3 },
        ],
        stocks: [
          { warehouse_code: 'KHO_MAU', item_type: 'PRODUCT', item_id: 101, quantity: 10 },
          { warehouse_code: 'KHO_MAU', item_type: 'PRODUCT', item_id: 102, quantity: 8 },
        ],
      });

      const [first, second] = await Promise.allSettled([
        service.confirmTransaction(1),
        service.confirmTransaction(1),
      ]);

      expect(first.status).toBe('fulfilled');
      expect(second.status).toBe('rejected');
      if (second.status === 'rejected') {
        expect(second.reason).toBeInstanceOf(BadRequestException);
        expect(second.reason.message).toBe('Phiếu đã được xử lý');
      }

      // 2 items adjusted exactly once each (never 4 calls)
      expect(adjustSpy).toHaveBeenCalledTimes(2);
      expect(getPersistedTx().status).toBe(SampleTransactionStatus.COMPLETED);
      expect(getPersistedStocks().find((s) => s.item_id === 101)?.quantity).toBe(7);
      expect(getPersistedStocks().find((s) => s.item_id === 102)?.quantity).toBe(6);
      expect(getPersistedHistories()).toHaveLength(2);

      // Verify pessimistic_write lock order before adjustStock
      expect(lockEvents.slice(0, 6)).toEqual([
        'LOCK:SampleTransaction:1',
        'LOCK:Warehouse:KHO_MAU',
        'LOCK:Product:101',
        'LOCK:Product:102',
        'LOCK:Stock:KHO_MAU:101',
        'LOCK:Stock:KHO_MAU:102',
      ]);
    });

    it('rolls back first line stock mutation and keeps DRAFT status when a mid-loop error occurs', async () => {
      const {
        service,
        adjustSpy,
        getPersistedTx,
        getPersistedStocks,
        getPersistedHistories,
      } = createTransactionalSamplesHarness({
        type: SampleTransactionType.EXPORT,
        items: [
          { id: 11, product_id: 101, quantity: 3 },
          { id: 12, product_id: 102, quantity: 4 },
        ],
        stocks: [
          { warehouse_code: 'KHO_MAU', item_type: 'PRODUCT', item_id: 101, quantity: 10 },
          { warehouse_code: 'KHO_MAU', item_type: 'PRODUCT', item_id: 102, quantity: 8 },
        ],
        failOnProductId: 102,
      });

      await expect(service.confirmTransaction(1)).rejects.toThrow(
        'Simulated failure on second sample line',
      );

      expect(adjustSpy).toHaveBeenCalledTimes(2);
      // Transaction rolled back: status stays DRAFT, KHO_MAU stock untouched, no StockHistory committed
      expect(getPersistedTx().status).toBe(SampleTransactionStatus.DRAFT);
      expect(getPersistedStocks().find((s) => s.item_id === 101)?.quantity).toBe(10);
      expect(getPersistedStocks().find((s) => s.item_id === 102)?.quantity).toBe(8);
      expect(getPersistedHistories()).toHaveLength(0);
    });
  });
});
