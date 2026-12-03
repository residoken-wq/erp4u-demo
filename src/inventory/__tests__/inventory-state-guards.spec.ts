import { BadRequestException } from '@nestjs/common';
import { InventoryService } from '../inventory.service';
import { GoodsReceiptStatus } from '../entities/goods-receipt.entity';
import { GoodsIssueStatus, GoodsIssueType } from '../entities/goods-issue.entity';
import { POStatus } from '../../purchasing/entities/purchase-order.entity';
import { PfoStatus } from '../../planning/pfo.entity';
import { BookingStatus } from '../../sales/sales-order-item.entity';

describe('Inventory State Guards (STATE-FIX-A S4 & S5)', () => {
  let service: InventoryService;
  let mockHistoryRepo: any;
  let mockStockRepo: any;
  let mockProductRepo: any;
  let mockMaterialRepo: any;
  let mockReceiptRepo: any;
  let mockReceiptItemRepo: any;
  let mockSupplierRepo: any;
  let mockPoRepo: any;
  let mockPoItemRepo: any;
  let mockGoodsIssueRepo: any;
  let mockGiItemRepo: any;
  let mockSupplierStockRepo: any;
  let mockSupplierTxRepo: any;
  let mockFinanceService: any;
  let mockPlanningService: any;

  beforeEach(() => {
    mockHistoryRepo = {
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => d),
    };
    mockStockRepo = {
      findOne: jest.fn().mockResolvedValue({ item_type: 'MATERIAL', item_id: 1, warehouse_code: 'KHO_NPL', quantity: 100 }),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => d),
      find: jest.fn().mockResolvedValue([{ warehouse_code: 'KHO_NPL', quantity: 100 }]),
    };
    mockProductRepo = {
      findOne: jest.fn(),
      update: jest.fn(async () => ({ affected: 1 })),
    };
    mockMaterialRepo = {
      findOne: jest.fn(async ({ where: { id } }) => ({ id, code: `MAT-${id}`, quantity_in_stock: 100 })),
      update: jest.fn(async () => ({ affected: 1 })),
      save: jest.fn(async (m) => m),
    };
    mockReceiptRepo = {
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (r) => r),
      delete: jest.fn(async () => ({ affected: 1 })),
    };
    mockReceiptItemRepo = {
      save: jest.fn(async (i) => i),
    };
    mockSupplierRepo = {
      findOne: jest.fn().mockResolvedValue({ id: 1, debt: 0 }),
      save: jest.fn(async (s) => s),
    };
    mockPoRepo = {
      findOne: jest.fn(),
      save: jest.fn(async (po) => po),
    };
    mockPoItemRepo = {
      findOne: jest.fn().mockResolvedValue({ id: 1, unit_price: 10000 }),
    };
    mockGoodsIssueRepo = {
      findOne: jest.fn(),
      save: jest.fn(async (gi) => gi),
      delete: jest.fn(async () => ({ affected: 1 })),
      manager: {
        findOne: jest.fn(),
        update: jest.fn(async () => ({ affected: 1 })),
      },
    };
    mockGoodsIssueRepo.manager.transaction = async callback => callback({
      getRepository: entity => ({
        GoodsIssue: mockGoodsIssueRepo,
        GoodsIssueItem: mockGiItemRepo,
        Material: mockMaterialRepo,
        Product: mockProductRepo,
        InventoryStock: mockStockRepo,
        StockHistory: mockHistoryRepo,
        SupplierStock: mockSupplierStockRepo,
        SupplierTransaction: mockSupplierTxRepo,
      })[entity.name],
    });
    mockGiItemRepo = {
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (i) => i),
      remove: jest.fn(async () => ({})),
      delete: jest.fn(async () => ({ affected: 1 })),
    };
    mockSupplierStockRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (s) => s),
    };
    mockSupplierTxRepo = {
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (t) => t),
    };
    mockFinanceService = {
      createTransaction: jest.fn(async () => ({})),
    };
    mockPlanningService = {
      findOne: jest.fn().mockResolvedValue(null),
    };

    service = new InventoryService(
      mockHistoryRepo,
      mockStockRepo,
      mockProductRepo,
      mockMaterialRepo,
      mockReceiptRepo,
      mockReceiptItemRepo,
      {} as any,
      mockSupplierRepo,
      mockPoRepo,
      mockPoItemRepo,
      {} as any,
      mockGoodsIssueRepo,
      mockGiItemRepo,
      mockSupplierStockRepo,
      mockSupplierTxRepo,
      { getProductBOM: jest.fn().mockResolvedValue([]) } as any,
      mockFinanceService,
      mockPlanningService,
    );
  });

  describe('S4: GoodsReceipt confirm & delete', () => {
    it.each([
      [POStatus.DRAFT],
      [POStatus.SENT],
      [POStatus.DELIVERED],
      [POStatus.COMPLETED],
      [POStatus.CANCELLED],
    ])('blocks confirmReceipt when linked PO is in %s before any stock/debt write', async (poStatus) => {
      mockReceiptRepo.findOne.mockResolvedValue({
        id: 1,
        code: 'PNK-001',
        po_id: 10,
        status: GoodsReceiptStatus.DRAFT,
        items: [{ id: 100, material_id: 1, po_item_id: 1, quantity: 10 }],
        purchase_order: { id: 10, status: poStatus, supplier_id: 1, items: [{ id: 1, quantity: 10 }] },
      });

      await expect(service.confirmReceipt(1, { shipping_fee: 50000 })).rejects.toThrow(BadRequestException);
      expect(mockReceiptRepo.save).not.toHaveBeenCalled();
      expect(mockStockRepo.save).not.toHaveBeenCalled();
      expect(mockSupplierRepo.save).not.toHaveBeenCalled();
    });

    it.each([
      [POStatus.CONFIRMED],
      [POStatus.ORDERED],
      [POStatus.PARTIAL_DELIVERED],
    ])('allows confirmReceipt when linked PO is in %s', async (poStatus) => {
      const po = { id: 10, status: poStatus, supplier_id: 1, total_amount: 0, items: [{ id: 1, quantity: 10 }] };
      const receipt = {
        id: 2,
        code: 'PNK-002',
        po_id: 10,
        status: GoodsReceiptStatus.DRAFT,
        shipping_fee: 0,
        items: [{ id: 100, material_id: 1, po_item_id: 1, quantity: 10 }],
        purchase_order: po,
      };
      mockReceiptRepo.findOne.mockResolvedValue(receipt);
      mockPoRepo.findOne.mockResolvedValue(po);
      mockReceiptRepo.find.mockResolvedValue([{ ...receipt, status: GoodsReceiptStatus.COMPLETED }]);

      const res = await service.confirmReceipt(2);

      expect(res.receipt.status).toBe(GoodsReceiptStatus.COMPLETED);
      expect(mockStockRepo.save).toHaveBeenCalled();
      expect(mockPoRepo.save).toHaveBeenCalled();
    });

    it('keeps current behavior for GoodsReceipt without linked PO', async () => {
      mockReceiptRepo.findOne.mockResolvedValue({
        id: 3,
        code: 'PNK-NO-PO',
        po_id: null,
        purchase_order: null,
        status: GoodsReceiptStatus.DRAFT,
        shipping_fee: 0,
        items: [{ id: 101, material_id: 1, quantity: 5 }],
      });

      const res = await service.confirmReceipt(3);
      expect(res.receipt.status).toBe(GoodsReceiptStatus.COMPLETED);
      expect(mockStockRepo.save).toHaveBeenCalled();
    });

    it('still allows deleting DRAFT receipt even when PO is closed/cancelled', async () => {
      mockReceiptRepo.findOne.mockResolvedValue({
        id: 4,
        po_id: 99,
        status: GoodsReceiptStatus.DRAFT,
      });

      const res = await service.deleteDraftReceipt(4);
      expect(res.success).toBe(true);
      expect(mockReceiptRepo.delete).toHaveBeenCalledWith(4);
    });

    it.each([POStatus.CANCELLED, POStatus.COMPLETED])(
      'blocks createDraftReceipt when linked PO is %s',
      async (poStatus) => {
        mockPoRepo.findOne.mockResolvedValue({ id: 55, status: poStatus });
        await expect(
          service.createDraftReceipt({ po_id: 55, items: [{ material_id: 1, quantity: 5 }] }),
        ).rejects.toThrow(BadRequestException);
        expect(mockReceiptRepo.save).not.toHaveBeenCalled();
      },
    );
  });

  describe('S5: GoodsIssue update, link-po, confirm, delivered, delete', () => {
    it.each([
      [PfoStatus.READY_TO_SHIP],
      [PfoStatus.RECEIVING],
      [PfoStatus.RECONCILIATION],
      [PfoStatus.CLOSED],
    ])('blocks updateGoodsIssue, confirmGoodsIssue, markGoodsIssueDelivered when PFO is %s', async (pfoStatus) => {
      mockGoodsIssueRepo.findOne.mockResolvedValue({
        id: 10,
        code: 'PXK-10',
        status: GoodsIssueStatus.DRAFT,
        pfo_id: 20,
        po_id: null,
        items: [{ id: 1, material_id: 1, quantity: 5 }],
      });
      mockGoodsIssueRepo.manager.findOne.mockResolvedValue({ id: 20, status: pfoStatus });

      await expect(service.updateGoodsIssue(10, { note: 'Edit' })).rejects.toThrow(BadRequestException);
      await expect(service.confirmGoodsIssue(10)).rejects.toThrow(BadRequestException);

      mockGoodsIssueRepo.findOne.mockResolvedValueOnce({
        id: 10,
        code: 'PXK-10',
        status: GoodsIssueStatus.CONFIRMED,
        pfo_id: 20,
        po_id: null,
      });
      await expect(service.markGoodsIssueDelivered(10)).rejects.toThrow(BadRequestException);

      expect(mockGoodsIssueRepo.save).not.toHaveBeenCalled();
      expect(mockStockRepo.save).not.toHaveBeenCalled();
    });

    it.each([
      [POStatus.DRAFT],
      [POStatus.COMPLETED],
      [POStatus.CANCELLED],
    ])('blocks updateGoodsIssue, confirmGoodsIssue, markGoodsIssueDelivered when linked PO is %s', async (poStatus) => {
      mockGoodsIssueRepo.findOne.mockResolvedValue({
        id: 11,
        code: 'PXK-11',
        status: GoodsIssueStatus.DRAFT,
        pfo_id: null,
        po_id: 30,
        items: [{ id: 1, material_id: 1, quantity: 5 }],
      });
      mockPoRepo.findOne.mockResolvedValue({ id: 30, status: poStatus, pfo_id: 21 });
      mockGoodsIssueRepo.manager.findOne.mockResolvedValue({ id: 21, status: PfoStatus.IN_PRODUCTION });

      await expect(service.updateGoodsIssue(11, { note: 'Edit' })).rejects.toThrow(BadRequestException);
      await expect(service.confirmGoodsIssue(11)).rejects.toThrow(BadRequestException);

      mockGoodsIssueRepo.findOne.mockResolvedValueOnce({
        id: 11,
        code: 'PXK-11',
        status: GoodsIssueStatus.CONFIRMED,
        pfo_id: null,
        po_id: 30,
      });
      await expect(service.markGoodsIssueDelivered(11)).rejects.toThrow(BadRequestException);

      expect(mockGoodsIssueRepo.save).not.toHaveBeenCalled();
      expect(mockStockRepo.save).not.toHaveBeenCalled();
    });

    it('blocks updateGoodsIssue when changing target pfo_id/po_id to closed/cancelled parent or changing link after CONFIRMED', async () => {
      mockGoodsIssueRepo.findOne.mockResolvedValue({
        id: 12,
        status: GoodsIssueStatus.DRAFT,
        pfo_id: 20,
        po_id: 30,
        items: [],
      });
      mockPoRepo.findOne
        .mockResolvedValueOnce({ id: 30, status: POStatus.CONFIRMED, pfo_id: 20 })
        .mockResolvedValueOnce({ id: 31, status: POStatus.CANCELLED, pfo_id: 20 });
      mockGoodsIssueRepo.manager.findOne.mockResolvedValue({ id: 20, status: PfoStatus.MATERIAL_PREP });

      await expect(service.updateGoodsIssue(12, { po_id: 31 })).rejects.toThrow(BadRequestException);

      mockGoodsIssueRepo.findOne.mockResolvedValue({
        id: 13,
        status: GoodsIssueStatus.CONFIRMED,
        pfo_id: 20,
        po_id: 30,
        supplier_id: 5,
        items: [],
      });
      mockPoRepo.findOne.mockResolvedValue({ id: 30, status: POStatus.ORDERED, pfo_id: 20 });
      mockGoodsIssueRepo.manager.findOne.mockResolvedValue({ id: 20, status: PfoStatus.IN_PRODUCTION });

      await expect(service.updateGoodsIssue(13, { po_id: 32 })).rejects.toThrow(BadRequestException);

      // Updating only note/vehicle on CONFIRMED with valid parents is allowed
      await service.updateGoodsIssue(13, { pfo_id: 20, po_id: 30, supplier_id: 5, note: 'Xe 51A' });
      expect(mockGoodsIssueRepo.save).toHaveBeenCalled();
    });

    it('validates target PO & PFO in linkGoodsIssueToPo', async () => {
      mockGoodsIssueRepo.findOne.mockResolvedValue({
        id: 14,
        status: GoodsIssueStatus.DRAFT,
        pfo_id: 20,
        po_id: null,
      });
      mockGoodsIssueRepo.manager.findOne.mockResolvedValue({ id: 20, status: PfoStatus.MATERIAL_PREP });
      mockPoRepo.findOne.mockResolvedValue({ id: 40, status: POStatus.DRAFT, pfo_id: 20 });

      await expect(service.linkGoodsIssueToPo(14, 40)).rejects.toThrow(BadRequestException);

      mockPoRepo.findOne.mockResolvedValue({ id: 41, status: POStatus.CONFIRMED, pfo_id: 999 });
      await expect(service.linkGoodsIssueToPo(14, 41)).rejects.toThrow(BadRequestException);

      mockPoRepo.findOne.mockResolvedValue({ id: 42, status: POStatus.CONFIRMED, pfo_id: 20 });
      const linked = await service.linkGoodsIssueToPo(14, 42);
      expect(linked.po_id).toBe(42);
    });

    it('confirmGoodsIssue advances PFO from MATERIAL_PREP to IN_PRODUCTION and confirms TEMPORARY bookings', async () => {
      mockGoodsIssueRepo.findOne.mockResolvedValue({
        id: 15,
        code: 'PXK-15',
        type: GoodsIssueType.OUTSOURCING,
        status: GoodsIssueStatus.DRAFT,
        pfo_id: 25,
        po_id: 35,
        supplier_id: 7,
        items: [{ id: 1, material_id: 1, quantity: 3, material: { cost_price: 0 } }],
      });
      mockPoRepo.findOne.mockResolvedValue({ id: 35, status: POStatus.CONFIRMED, pfo_id: 25 });
      mockGoodsIssueRepo.manager.findOne.mockResolvedValue({ id: 25, status: PfoStatus.MATERIAL_PREP, sales_order_id: 88 });

      const res = await service.confirmGoodsIssue(15);

      expect(res.status).toBe(GoodsIssueStatus.CONFIRMED);
      expect(mockGoodsIssueRepo.manager.update).toHaveBeenCalledWith('ProductionFulfillmentOrder', 25, { status: PfoStatus.IN_PRODUCTION });
      expect(mockGoodsIssueRepo.manager.update).toHaveBeenCalledWith(
        expect.anything(),
        { order_id: 88, booking_status: BookingStatus.TEMPORARY },
        { booking_status: BookingStatus.CONFIRMED, booking_expires_at: null },
      );
    });

    it('confirmGoodsIssue does NOT force PFO.status backwards when PFO is already QC', async () => {
      mockGoodsIssueRepo.findOne.mockResolvedValue({
        id: 16,
        code: 'PXK-16',
        type: GoodsIssueType.PRODUCTION,
        status: GoodsIssueStatus.DRAFT,
        pfo_id: 26,
        po_id: 36,
        items: [{ id: 2, material_id: 1, quantity: 2, material: { cost_price: 0 } }],
      });
      mockPoRepo.findOne.mockResolvedValue({ id: 36, status: POStatus.ORDERED, pfo_id: 26 });
      mockGoodsIssueRepo.manager.findOne.mockResolvedValue({ id: 26, status: PfoStatus.QC, sales_order_id: 89 });

      const res = await service.confirmGoodsIssue(16);

      expect(res.status).toBe(GoodsIssueStatus.CONFIRMED);
      expect(mockGoodsIssueRepo.manager.update).not.toHaveBeenCalledWith(
        'ProductionFulfillmentOrder',
        26,
        expect.anything(),
      );
    });

    it('markGoodsIssueDelivered requires CONFIRMED status and transitions to DELIVERED when parents are valid', async () => {
      mockGoodsIssueRepo.findOne.mockResolvedValueOnce({
        id: 17,
        status: GoodsIssueStatus.DRAFT,
        pfo_id: 27,
        po_id: null,
      });
      await expect(service.markGoodsIssueDelivered(17)).rejects.toThrow(BadRequestException);

      mockGoodsIssueRepo.findOne.mockResolvedValueOnce({
        id: 17,
        status: GoodsIssueStatus.CONFIRMED,
        pfo_id: 27,
        po_id: 37,
      });
      mockPoRepo.findOne.mockResolvedValue({ id: 37, status: POStatus.ORDERED, pfo_id: 27 });
      mockGoodsIssueRepo.manager.findOne.mockResolvedValue({ id: 27, status: PfoStatus.IN_PRODUCTION });

      const res = await service.markGoodsIssueDelivered(17);
      expect(res.status).toBe(GoodsIssueStatus.DELIVERED);
    });

    it.each([
      [GoodsIssueStatus.CONFIRMED],
      [GoodsIssueStatus.DELIVERED],
    ])('blocks deleteGoodsIssue when status is %s with return-note message', async (giStatus) => {
      mockGoodsIssueRepo.findOne.mockResolvedValue({
        id: 18,
        status: giStatus,
        items: [{ id: 1, material_id: 1, quantity: 5 }],
      });

      await expect(service.deleteGoodsIssue(18)).rejects.toThrow('Phiếu đã xuất — lập phiếu nhập hoàn trả NPL');
      expect(mockMaterialRepo.save).not.toHaveBeenCalled();
      expect(mockGoodsIssueRepo.delete).not.toHaveBeenCalled();
    });

    it('allows deleteGoodsIssue when status is DRAFT', async () => {
      mockGoodsIssueRepo.findOne.mockResolvedValue({
        id: 19,
        status: GoodsIssueStatus.DRAFT,
        items: [{ id: 1, material_id: 1, quantity: 5 }],
      });

      const res = await service.deleteGoodsIssue(19);
      expect(res.success).toBe(true);
      expect(mockGiItemRepo.delete).toHaveBeenCalledWith({ issue_id: 19 });
      expect(mockGoodsIssueRepo.delete).toHaveBeenCalledWith(19);
    });
  });

  describe('internal flows remain unaffected', () => {
    it('updatePODeliveryStatus does not overwrite COMPLETED or CANCELLED PO', async () => {
      const completedPo = { id: 50, status: POStatus.COMPLETED, items: [{ id: 1, quantity: 10 }] };
      mockPoRepo.findOne.mockResolvedValue(completedPo);

      await (service as any).updatePODeliveryStatus(50);

      expect(mockPoRepo.save).not.toHaveBeenCalled();
    });
  });
});
