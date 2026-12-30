jest.mock('../inventory-lock.helper', () => require('./mock-warehouse-locks').mockWarehouseLockQueries());

import { BadRequestException } from '@nestjs/common';
import { POStatus, POType } from '../../purchasing/entities/purchase-order.entity';
import { GoodsIssue, GoodsIssueStatus, GoodsIssueType } from '../entities/goods-issue.entity';
import { GoodsIssueItem } from '../entities/goods-issue-item.entity';
import { GoodsReceipt, GoodsReceiptStatus } from '../entities/goods-receipt.entity';
import { GoodsReceiptItem } from '../entities/goods-receipt-item.entity';
import { InventoryStock } from '../inventory-stock.entity';
import { PurchaseOrder } from '../../purchasing/entities/purchase-order.entity';
import { PurchaseOrderItem } from '../../purchasing/entities/purchase-order-item.entity';
import { Product } from '../../products/product.entity';
import { InventoryService } from '../inventory.service';

function makeService(overrides: Record<string, any> = {}) {
  const base: any = {
    stockRepo: { find: jest.fn(), findOne: jest.fn(), clear: jest.fn(), create: jest.fn((d) => d), save: jest.fn(), manager: {} },
    historyRepo: { find: jest.fn(), clear: jest.fn() },
    productRepo: { findOne: jest.fn(), createQueryBuilder: jest.fn() },
    materialRepo: { findOne: jest.fn(), createQueryBuilder: jest.fn() },
    carrierRepo: { find: jest.fn(), create: jest.fn((d) => d), save: jest.fn(), update: jest.fn(), findOne: jest.fn(), delete: jest.fn() },
    receiptRepo: { find: jest.fn(), findOne: jest.fn(), create: jest.fn((d) => d), save: jest.fn(), delete: jest.fn(), manager: {} },
    receiptItemRepo: { create: jest.fn((d) => d), save: jest.fn() },
    poRepo: { find: jest.fn(), findOne: jest.fn(), manager: {} },
    goodsIssueRepo: { find: jest.fn(), findOne: jest.fn(), create: jest.fn((d) => d), save: jest.fn(), delete: jest.fn(), manager: {} },
    giItemRepo: { create: jest.fn((d) => d), save: jest.fn(), remove: jest.fn(), delete: jest.fn() },
    supplierStockRepo: { find: jest.fn() },
    supplierTxRepo: { createQueryBuilder: jest.fn() },
    deliveryRepo: { find: jest.fn() },
  };
  return Object.assign(Object.create(InventoryService.prototype), base, overrides) as InventoryService;
}

describe('InventoryService (cov18 rejection & boundary cases)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('handles shipping carrier CRUD methods', async () => {
    const carrierRepo = {
      find: jest.fn().mockResolvedValue([{ id: 1, name: 'Test Express' }]),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => ({ id: 2, ...d })),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      findOne: jest.fn().mockResolvedValue({ id: 2, name: 'Updated Express' }),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const svc = makeService({ carrierRepo });

    expect(await svc.getAllShippingCarriers()).toEqual([{ id: 1, name: 'Test Express' }]);
    expect(await svc.createShippingCarrier({ name: 'Test Express' })).toEqual({ id: 2, name: 'Test Express' });
    expect(await svc.updateShippingCarrier(2, { name: 'Updated Express' })).toEqual({ id: 2, name: 'Updated Express' });
    expect(await svc.deleteShippingCarrier(2)).toEqual({ success: true, message: 'Đã xóa đơn vị vận chuyển' });
  });

  it('getProductStocks, getHistory, and getMaterialWarehouseStocks handle empty and non-empty inputs', async () => {
    const stockRepo = { find: jest.fn().mockResolvedValue([{ item_id: 5, quantity: 12 }]) };
    const historyRepo = { find: jest.fn().mockResolvedValue([{ id: 1 }]) };
    const svc = makeService({ stockRepo, historyRepo });

    const mgrStockRepo = { find: jest.fn().mockResolvedValue([{ item_id: 1 }]) };
    const mgr: any = { getRepository: jest.fn().mockReturnValue(mgrStockRepo) };
    expect(await svc.getProductStocks([], mgr)).toEqual([]);
    expect(await svc.getProductStocks([1], mgr)).toEqual([{ item_id: 1 }]);
    expect(await svc.getHistory()).toEqual([{ id: 1 }]);

    expect(await svc.getMaterialWarehouseStocks([])).toEqual({});
    expect(await svc.getMaterialWarehouseStocks([-1, NaN])).toEqual({});
    expect(await svc.getMaterialWarehouseStocks([5, 5])).toEqual({ 5: 12 });
  });

  it('getStockQuantity handles direct read, transactional auto-create, and concurrent insert catch', async () => {
    const stockRepo = { findOne: jest.fn().mockResolvedValue(null) };
    const svc = makeService({ stockRepo });
    expect(await svc.getStockQuantity('MATERIAL', 10)).toBe(0);

    const txStockRepo = {
      findOne: jest.fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ quantity: 7 }),
      create: jest.fn((d) => d),
      save: jest.fn().mockRejectedValueOnce(new Error('duplicate key')),
    };
    const txProdRepo = { findOne: jest.fn().mockResolvedValue({ id: 10 }) };
    const mgr: any = {
      getRepository: jest.fn((ent) => (ent === Product ? txProdRepo : txStockRepo)),
    };
    expect(await svc.getStockQuantity('PRODUCT', 10, 'KHO_TP', mgr)).toBe(7);
  });

  it('resetAllStocks clears history/stock and resets product & material stock to 0', async () => {
    const qbProd = { update: jest.fn().mockReturnThis(), set: jest.fn().mockReturnThis(), execute: jest.fn().mockResolvedValue({}) };
    const qbMat = { update: jest.fn().mockReturnThis(), set: jest.fn().mockReturnThis(), execute: jest.fn().mockResolvedValue({}) };
    const historyRepo = { clear: jest.fn().mockResolvedValue(undefined) };
    const stockRepo = { clear: jest.fn().mockResolvedValue(undefined) };
    const svc = makeService({
      historyRepo,
      stockRepo,
      productRepo: { createQueryBuilder: jest.fn().mockReturnValue(qbProd) },
      materialRepo: { createQueryBuilder: jest.fn().mockReturnValue(qbMat) },
    });

    const res = await svc.resetAllStocks();
    expect(historyRepo.clear).toHaveBeenCalled();
    expect(stockRepo.clear).toHaveBeenCalled();
    expect(qbProd.set).toHaveBeenCalledWith({ quantity_in_stock: 0 });
    expect(qbMat.set).toHaveBeenCalledWith({ quantity_in_stock: 0 });
    expect(res.message).toMatch(/reset/i);
  });

  it('getSupplierStocks applies optional date filters and getAllSupplierStocks returns all', async () => {
    const qb: any = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([{ id: 9 }]),
    };
    const supplierStockRepo = { find: jest.fn().mockResolvedValue([{ supplier_id: 3 }]) };
    const supplierTxRepo = { createQueryBuilder: jest.fn().mockReturnValue(qb) };
    const svc = makeService({ supplierStockRepo, supplierTxRepo });

    const res = await svc.getSupplierStocks(3, '2026-01-01', '2026-12-31');
    expect(qb.andWhere).toHaveBeenCalledWith('tx.created_at >= :startDate', { startDate: new Date('2025-12-31T17:00:00Z') });
    expect(qb.andWhere).toHaveBeenCalledWith('tx.created_at < :endDate', { endDate: new Date('2026-12-31T17:00:00Z') });
    expect(res).toEqual({
      stocks: [{ supplier_id: 3 }],
      transactions: [{ id: 9 }],
      transactions_truncated: false,
      transactions_limit: 500,
    });
    expect(await svc.getAllSupplierStocks()).toEqual([{ supplier_id: 3 }]);
  });

  describe('createPurchaseReceiptDraft & createDraftReceipt & deleteDraftReceipt guards', () => {
    it('rejects empty items and non-string note before hitting DB', async () => {
      const svc = makeService();
      await expect(svc.createPurchaseReceiptDraft(1, { items: [] })).rejects.toThrow(BadRequestException);
      await expect(
        svc.createPurchaseReceiptDraft(1, { items: [{ material_id: 1, quantity: 1 }], note: 123 as any }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects missing PO, invalid PO status, cancelled parent PO, and invalid quantities', async () => {
      const poRepo = { findOne: jest.fn() };
      const poItemRepo = { find: jest.fn().mockResolvedValue([{ id: 10, material_id: 5, quantity: 10 }]) };
      const receiptRepo = { find: jest.fn().mockResolvedValue([]), create: jest.fn((d) => d), save: jest.fn() };
      const receiptItemRepo = { create: jest.fn((d) => d), save: jest.fn() };
      const mgr: any = {
        getRepository: jest.fn((e) => {
          if (e === PurchaseOrder) return poRepo;
          if (e === PurchaseOrderItem) return poItemRepo;
          if (e === GoodsReceipt) return receiptRepo;
          if (e === GoodsReceiptItem) return receiptItemRepo;
          return {};
        }),
      };
      const svc = makeService({
        poRepo: { manager: { transaction: jest.fn((fn) => fn(mgr)) } },
      });

      poRepo.findOne.mockResolvedValueOnce(null);
      await expect(svc.createPurchaseReceiptDraft(1, { items: [{ material_id: 5, quantity: 1 }] })).rejects.toThrow(
        /không tồn tại/,
      );

      poRepo.findOne.mockResolvedValueOnce({ id: 1, status: POStatus.CANCELLED });
      await expect(svc.createPurchaseReceiptDraft(1, { items: [{ material_id: 5, quantity: 1 }] })).rejects.toThrow(
        /trạng thái/,
      );

      poRepo.findOne
        .mockResolvedValueOnce({ id: 2, status: POStatus.CONFIRMED, parent_po_id: 99 })
        .mockResolvedValueOnce({ id: 99, status: POStatus.CANCELLED });
      await expect(svc.createPurchaseReceiptDraft(2, { items: [{ material_id: 5, quantity: 1 }] })).rejects.toThrow(
        /PO gộp đã hủy/,
      );

      poRepo.findOne.mockResolvedValueOnce({ id: 3, status: POStatus.CONFIRMED });
      await expect(svc.createPurchaseReceiptDraft(3, { items: [{ material_id: 5, quantity: 0 }] })).rejects.toThrow(
        /dương/,
      );

      poRepo.findOne.mockResolvedValueOnce({ id: 3, status: POStatus.CONFIRMED });
      await expect(svc.createPurchaseReceiptDraft(3, { items: [{ material_id: 5, quantity: 1.234 }] })).rejects.toThrow(
        /hai chữ số thập phân/,
      );
    });

    it('enforces outsourcing semi_finished_products output limits and unresolved PO item matching', async () => {
      const poRepo = {
        findOne: jest.fn().mockResolvedValue({
          id: 10,
          status: POStatus.CONFIRMED,
          type: POType.OUTSOURCING,
          semi_finished_products: [{ product_id: 77, output_quantity: 5 }],
        }),
      };
      const poItemRepo = {
        find: jest.fn().mockResolvedValue([
          { id: 101, material_id: 50, quantity: 10 },
          { id: 102, material_id: 50, quantity: 10 },
        ]),
      };
      const receiptRepo = {
        find: jest.fn().mockResolvedValue([
          { items: [{ product_id: 77, material_id: null, po_item_id: null, quantity: 2 }, { material_id: 50, po_item_id: null, quantity: 1 }] },
        ]),
        create: jest.fn((d) => d),
        save: jest.fn(async (d) => d),
      };
      const receiptItemRepo = { create: jest.fn((d) => d), save: jest.fn(async (d) => d) };
      const mgr: any = {
        getRepository: jest.fn((e) => {
          if (e === PurchaseOrder) return poRepo;
          if (e === PurchaseOrderItem) return poItemRepo;
          if (e === GoodsReceipt) return receiptRepo;
          if (e === GoodsReceiptItem) return receiptItemRepo;
          return {};
        }),
      };
      const svc = makeService({
        poRepo: { manager: { transaction: jest.fn((fn) => fn(mgr)) } },
      });

      // Exceeds remaining 3 (5 - 2)
      await expect(
        svc.createPurchaseReceiptDraft(10, { items: [{ product_id: 77, quantity: 4 }] }),
      ).rejects.toThrow(/vượt số lượng bán thành phẩm/);

      // Ambiguous legacy receipt leaves po_item 101 unresolved
      await expect(
        svc.createPurchaseReceiptDraft(10, { items: [{ po_item_id: 101, quantity: 1 }] }),
      ).rejects.toThrow(/phiếu nhập cũ chưa gắn dòng đơn mua/);

      // Within remaining 3 succeeds
      const created = await svc.createPurchaseReceiptDraft(10, {
        items: [{ product_id: 77, quantity: 3 }],
        note: 'Nháp BTP test',
      });
      expect(created.status).toBe(GoodsReceiptStatus.DRAFT);
    });

    it('createDraftReceipt rejects missing or cancelled/completed PO', async () => {
      const poRepo = { findOne: jest.fn() };
      const svc = makeService({ poRepo });

      poRepo.findOne.mockResolvedValueOnce(null);
      await expect(svc.createDraftReceipt({ po_id: 99, items: [] })).rejects.toThrow(/không tồn tại/);

      poRepo.findOne.mockResolvedValueOnce({ id: 99, status: POStatus.COMPLETED });
      await expect(svc.createDraftReceipt({ po_id: 99, items: [] })).rejects.toThrow(/trạng thái/);
    });

    it('deleteDraftReceipt rejects missing, non-DRAFT, and concurrent 0-affected delete', async () => {
      const receiptRepo = {
        findOne: jest.fn(),
        delete: jest.fn(),
        manager: {
          transaction: jest.fn((fn) => fn({ getRepository: () => receiptRepo })),
        },
      };
      const svc = makeService({ receiptRepo });

      receiptRepo.findOne.mockResolvedValueOnce(null);
      await expect(svc.deleteDraftReceipt(1)).rejects.toThrow(/không tồn tại/);

      receiptRepo.findOne.mockResolvedValueOnce({ id: 1, status: GoodsReceiptStatus.COMPLETED });
      await expect(svc.deleteDraftReceipt(1)).rejects.toThrow(/Chỉ xóa được phiếu nháp/);

      receiptRepo.findOne.mockResolvedValueOnce({ id: 1, status: GoodsReceiptStatus.DRAFT });
      receiptRepo.delete.mockResolvedValueOnce({ affected: 0 });
      await expect(svc.deleteDraftReceipt(1)).rejects.toThrow(/Chỉ xóa được phiếu nháp/);

      receiptRepo.findOne.mockResolvedValueOnce({ id: 1, status: GoodsReceiptStatus.DRAFT });
      receiptRepo.delete.mockResolvedValueOnce({ affected: 1 });
      expect(await svc.deleteDraftReceipt(1)).toEqual({ success: true, message: 'Đã xóa phiếu nhập' });
    });

    it('getPendingReceipts, getPendingDeliveries, getCompletedDeliveries, getExportStockHistoryByReferenceCodes, getPosCheckoutStockHistories', async () => {
      const receiptRepo = { find: jest.fn().mockResolvedValue([{ id: 1 }]) };
      const deliveryRepo = { find: jest.fn().mockResolvedValue([{ id: 2 }]) };
      const historyRepo = { find: jest.fn().mockResolvedValue([{ id: 3 }]) };
      const svc = makeService({ receiptRepo, deliveryRepo, historyRepo });

      expect(await svc.getPendingReceipts()).toEqual([{ id: 1 }]);
      expect(await svc.getPendingDeliveries()).toEqual([{ id: 2 }]);
      expect(await svc.getCompletedDeliveries()).toEqual([{ id: 2 }]);
      expect(await svc.getExportStockHistoryByReferenceCodes([])).toEqual([]);
      expect(await svc.getExportStockHistoryByReferenceCodes(['XK-01'])).toEqual([{ id: 3 }]);
      expect(await svc.getPosCheckoutStockHistories(new Date('2026-01-01'), new Date('2026-01-02'))).toEqual([{ id: 3 }]);
    });
  });

  describe('GoodsIssue lifecycle (create, update, markDelivered, delete, list, detail)', () => {
    it('createGoodsIssue, getGoodsIssues, and getGoodsIssueDetail work with items and filters', async () => {
      const goodsIssueRepo = {
        create: jest.fn((d) => ({ ...d })),
        save: jest.fn(async (d) => ({ id: 50, ...d })),
        findOne: jest.fn().mockResolvedValue({ id: 50, status: GoodsIssueStatus.DRAFT }),
        find: jest.fn().mockResolvedValue([{ id: 50 }]),
      };
      const giItemRepo = { create: jest.fn((d) => d), save: jest.fn(async (d) => d) };
      const svc = makeService({ goodsIssueRepo, giItemRepo });

      const created = await svc.createGoodsIssue({
        type: GoodsIssueType.OUTSOURCING,
        items: [{ material_id: 3, quantity: 5 }],
      });
      expect(created?.id).toBe(50);
      expect(giItemRepo.save).toHaveBeenCalledTimes(1);

      expect(await svc.getGoodsIssues({ po_id: 1, supplier_id: 2 })).toEqual([{ id: 50 }]);
      expect(await svc.getGoodsIssueDetail(50)).toEqual({ id: 50, status: GoodsIssueStatus.DRAFT });
    });

    it('updateGoodsIssue updates DRAFT fields/items and blocks changing links on CONFIRMED issue', async () => {
      const giRepo = {
        findOne: jest.fn(),
        save: jest.fn(async (d) => d),
      };
      const giItemRepo = {
        remove: jest.fn().mockResolvedValue(undefined),
        create: jest.fn((d) => d),
        save: jest.fn(async (d) => d),
      };
      const svc = makeService({ goodsIssueRepo: giRepo, giItemRepo });

      giRepo.findOne.mockResolvedValueOnce(null);
      await expect(svc.updateGoodsIssue(1, { note: 'x' })).rejects.toThrow(/không tồn tại/);

      // CONFIRMED cannot change pfo_id, po_id, supplier_id
      giRepo.findOne.mockResolvedValue({
        id: 2,
        status: GoodsIssueStatus.CONFIRMED,
        pfo_id: null,
        po_id: null,
        supplier_id: 1,
        items: [],
      });
      await expect(svc.updateGoodsIssue(2, { pfo_id: 9 })).rejects.toThrow(/Lệnh SX/);
      await expect(svc.updateGoodsIssue(2, { po_id: 9 })).rejects.toThrow(/PO liên kết/);
      await expect(svc.updateGoodsIssue(2, { supplier_id: 9 })).rejects.toThrow(/Nhà gia công/);

      // DRAFT updates fields & replaces items
      const draftGi = {
        id: 3,
        status: GoodsIssueStatus.DRAFT,
        pfo_id: null,
        po_id: null,
        supplier_id: null,
        items: [{ id: 100 }],
      };
      giRepo.findOne.mockResolvedValue(draftGi);
      await svc.updateGoodsIssue(3, {
        note: 'Ghi chú test',
        vehicle: 'Xe 01',
        supplier_id: 2,
        production_order_id: 8,
        type: GoodsIssueType.PRODUCTION,
        delivery_mode: 'PER_ORDER',
        issue_date: '2026-12-08',
        items: [{ material_id: 4, quantity: 10 }],
      });
      expect(giItemRepo.remove).toHaveBeenCalledWith([{ id: 100 }]);
      expect(giItemRepo.save).toHaveBeenCalledTimes(1);
    });

    it('markGoodsIssueDelivered and deleteGoodsIssue enforce status guards', async () => {
      const giRepo = {
        findOne: jest.fn(),
        save: jest.fn(async (d) => d),
        delete: jest.fn(),
      };
      const giItemRepo = { delete: jest.fn() };
      const svc = makeService({ goodsIssueRepo: giRepo, giItemRepo });

      giRepo.findOne.mockResolvedValueOnce(null);
      await expect(svc.markGoodsIssueDelivered(1)).rejects.toThrow(/không tồn tại/);

      giRepo.findOne.mockResolvedValueOnce({ id: 1, status: GoodsIssueStatus.DRAFT });
      await expect(svc.markGoodsIssueDelivered(1)).rejects.toThrow(/CONFIRMED/);

      giRepo.findOne.mockResolvedValueOnce({ id: 1, status: GoodsIssueStatus.CONFIRMED, pfo_id: null, po_id: null });
      const delivered = await svc.markGoodsIssueDelivered(1);
      expect(delivered.status).toBe(GoodsIssueStatus.DELIVERED);

      giRepo.findOne.mockResolvedValueOnce(null);
      await expect(svc.deleteGoodsIssue(1)).rejects.toThrow(/không tồn tại/);

      giRepo.findOne.mockResolvedValueOnce({ id: 1, status: GoodsIssueStatus.CONFIRMED });
      await expect(svc.deleteGoodsIssue(1)).rejects.toThrow(/Phiếu đã xuất/);

      giRepo.findOne.mockResolvedValueOnce({ id: 1, status: 'UNKNOWN' as any });
      await expect(svc.deleteGoodsIssue(1)).rejects.toThrow(/Chỉ xóa được phiếu nháp/);

      giRepo.findOne.mockResolvedValueOnce({ id: 1, status: GoodsIssueStatus.DRAFT, items: [{ id: 10 }] });
      giRepo.delete.mockResolvedValueOnce({ affected: 1 });
      expect(await svc.deleteGoodsIssue(1)).toEqual({ success: true, message: 'Đã xóa phiếu xuất kho' });
      expect(giItemRepo.delete).toHaveBeenCalledWith({ issue_id: 1 });
    });
  });
});
