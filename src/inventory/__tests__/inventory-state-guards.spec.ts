import { BadRequestException } from '@nestjs/common';
import { InventoryService } from '../inventory.service';
import { GoodsReceipt, GoodsReceiptStatus } from '../entities/goods-receipt.entity';
import { GoodsReceiptItem } from '../entities/goods-receipt-item.entity';
import { GoodsIssueStatus, GoodsIssueType } from '../entities/goods-issue.entity';
import { PurchaseReturnItem } from '../entities/purchase-return-item.entity';
import { PurchaseOrder, POStatus, POType } from '../../purchasing/entities/purchase-order.entity';
import { PurchaseOrderItem } from '../../purchasing/entities/purchase-order-item.entity';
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

  describe('createPurchaseReceiptDraft', () => {
    function setup(status: POStatus, receipts: object[] = []) {
      const poRepo = { findOne: jest.fn().mockResolvedValue({ id: 55, status, supplier_id: 31 }) };
      const line = { id: 1, material_id: 11, quantity: '10.00', material: { code: 'DEMO-11' } };
      const receiptRepo = {
        find: jest.fn().mockResolvedValue(receipts),
        create: jest.fn((data) => data),
        save: jest.fn(),
      };
      const receiptItemRepo = { create: jest.fn((data) => data), save: jest.fn() };
      const repositories = new Map<Function, object>([
        [PurchaseOrder, poRepo],
        [PurchaseOrderItem, { find: jest.fn().mockResolvedValue([line]) }],
        [GoodsReceipt, receiptRepo],
        [GoodsReceiptItem, receiptItemRepo],
      ]);
      mockPoRepo.manager = {
        transaction: jest.fn((run) => run({ getRepository: (entity) => repositories.get(entity) })),
      };
      return { poRepo, receiptRepo, receiptItemRepo };
    }

    it.each([POStatus.CONFIRMED, POStatus.ORDERED, POStatus.PARTIAL_DELIVERED])(
      'saves a linked draft for %s using PO data and ignores client header overrides',
      async (status) => {
        const { poRepo, receiptRepo, receiptItemRepo } = setup(status);
        const input = {
          po_id: 99, supplier_id: 99, warehouse_code: 'DEMO-OTHER', status: 'COMPLETED',
          note: 'Demo 01', items: [{ sku: 'DEMO-11', quantity: 2, warehouse_id: 99 }],
        };
        const result = await service.createPurchaseReceiptDraft(55, input);
        expect(poRepo.findOne).toHaveBeenCalledWith({
          where: { id: 55 }, lock: { mode: 'pessimistic_write' },
        });
        expect(receiptRepo.save).toHaveBeenCalledWith(result);
        expect(result).toEqual({
          code: expect.stringMatching(/^PNK-/), po_id: 55, status: GoodsReceiptStatus.DRAFT,
          note: 'Demo 01', pfo_id: null, production_order_id: null, vat_basis: 'POST_VAT',
        });
        expect(receiptItemRepo.save).toHaveBeenCalledWith({
          receipt: result, po_item_id: 1, material_id: 11, product_id: undefined,
          quantity: 2, packing_data: null, production_order_id: null,
        });
      },
    );

    it.each([POStatus.DRAFT, POStatus.COMPLETED, POStatus.CANCELLED])(
      'rejects a draft for %s before saving',
      async (status) => {
        const { receiptRepo } = setup(status);
        await expect(service.createPurchaseReceiptDraft(55, {
          items: [{ po_item_id: 1, quantity: 1 }],
        })).rejects.toThrow(BadRequestException);
        expect(receiptRepo.save).not.toHaveBeenCalled();
      },
    );

    it('rejects duplicate lines whose combined quantity exceeds the remaining PO quantity', async () => {
      const { receiptRepo } = setup(POStatus.PARTIAL_DELIVERED, [
        { status: GoodsReceiptStatus.COMPLETED, items: [{ po_item_id: 1, quantity: '7.00' }] },
        { status: GoodsReceiptStatus.DRAFT, items: [{ po_item_id: 1, quantity: '1.00' }] },
      ]);
      await expect(service.createPurchaseReceiptDraft(55, {
        items: [{ po_item_id: 1, quantity: 1 }, { material_id: 11, quantity: 1.01 }],
      })).rejects.toThrow(BadRequestException);
      expect(receiptRepo.save).not.toHaveBeenCalled();
    });

    it('rejects material substituted on a valid PO line', async () => {
      const { receiptRepo } = setup(POStatus.CONFIRMED);
      await expect(service.createPurchaseReceiptDraft(55, {
        items: [{ po_item_id: 1, material_id: 99, quantity: 1 }],
      })).rejects.toThrow(BadRequestException);
      expect(receiptRepo.save).not.toHaveBeenCalled();
    });
  });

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

    it('PUR-REVIEW-FIX 1: re-checks PO head-room on confirm without item overrides (replacement draft after return cancelled)', async () => {
      const po = { id: 10, status: POStatus.PARTIAL_DELIVERED, supplier_id: 1, total_amount: 0, items: [{ id: 1, material_id: 1, quantity: 10 }] };
      const receipt = {
        id: 3,
        code: 'PNK-003',
        po_id: 10,
        status: GoodsReceiptStatus.DRAFT,
        shipping_fee: 0,
        items: [{ id: 300, material_id: 1, po_item_id: 1, quantity: 4 }],
        purchase_order: po,
      };
      mockReceiptRepo.findOne.mockResolvedValue(receipt);
      mockPoRepo.findOne.mockResolvedValue(po);
      // Đã nhận đủ 10; phiếu trả từng mở chỗ cho nhập bù đã bị huỷ nên không còn được trừ
      mockReceiptRepo.find.mockResolvedValue([
        { id: 1, status: GoodsReceiptStatus.COMPLETED, items: [{ po_item_id: 1, material_id: 1, quantity: 10 }] },
      ]);

      await expect(service.confirmReceipt(3)).rejects.toThrow('Số lượng nhập vượt số lượng còn lại trên đơn mua');
      expect(mockStockRepo.save).not.toHaveBeenCalled();
    });

    describe('GOLIVE-REVIEW2 2: outsourcing output lines (no po_item_id) on confirm without overrides', () => {
      const po = {
        id: 11, type: POType.OUTSOURCING, status: POStatus.PARTIAL_DELIVERED, supplier_id: 1, total_amount: 0,
        semi_finished_products: [{ product_id: 7, output_quantity: 100 }], items: [] as any[],
      };
      const setup = (returnStatus: string | null) => {
        const receipt = {
          id: 4, code: 'PNK-004', po_id: 11, status: GoodsReceiptStatus.DRAFT, shipping_fee: 0,
          items: [{ id: 400, product_id: 7, material_id: null, po_item_id: null, quantity: 20 }],
          purchase_order: po,
        };
        mockReceiptRepo.findOne.mockResolvedValue(receipt);
        mockPoRepo.findOne.mockResolvedValue(po);
        mockReceiptRepo.find.mockResolvedValue([
          { id: 1, status: GoodsReceiptStatus.COMPLETED, items: [{ po_item_id: null, material_id: null, product_id: 7, quantity: 100 }] },
        ]);
        const returnItemFind = jest.fn(async ({ where }: any) => (returnStatus && where?.child_po_id === 11
          ? [{ id: 1, child_po_id: 11, po_item_id: null, material_id: null, product_id: 7, quantity: 20,
              purchase_return: { return_type: 'VENDOR_RETURN', status: returnStatus } }]
          : []));
        (service as any).purchaseReturnItemRepo = { find: returnItemFind };
        return returnItemFind;
      };

      it('blocks the replacement draft once the vendor return that opened head-room was cancelled', async () => {
        setup(null);
        await expect(service.confirmReceipt(4)).rejects.toThrow('Số lượng nhập vượt số lượng bán thành phẩm còn lại trên đơn mua');
        expect(mockStockRepo.save).not.toHaveBeenCalled();
      });

      it('counts the still-active output return as head-room', async () => {
        const returnItemFind = setup('STOCK_CONFIRMED');
        mockProductRepo.findOne.mockResolvedValue({ id: 7, sku: 'BTP-DEMO-07', quantity_in_stock: 0 });
        const res = await service.confirmReceipt(4);
        expect(res.receipt.status).toBe(GoodsReceiptStatus.COMPLETED);
        expect(returnItemFind).toHaveBeenCalledWith(expect.objectContaining({
          where: expect.objectContaining({ child_po_id: 11, product_id: expect.anything() }),
        }));
      });
    });

    describe('GOLIVE-REVIEW2 3: legacy receipt lines without po_item_id matching several PO items', () => {
      const setup = () => {
        const po = {
          id: 12, status: POStatus.PARTIAL_DELIVERED, supplier_id: 1, total_amount: 0,
          items: [{ id: 1, material_id: 1, quantity: 10 }, { id: 2, material_id: 1, quantity: 10 }],
        };
        const receipt = {
          id: 5, code: 'PNK-005', po_id: 12, status: GoodsReceiptStatus.DRAFT, shipping_fee: 0,
          items: [{ id: 500, material_id: 1, po_item_id: 1, quantity: 4 }],
          purchase_order: po,
        };
        mockReceiptRepo.findOne.mockResolvedValue(receipt);
        mockPoRepo.findOne.mockResolvedValue(po);
        mockReceiptRepo.find.mockResolvedValue([
          { id: 1, status: GoodsReceiptStatus.COMPLETED, items: [{ po_item_id: null, material_id: 1, quantity: 5 }] },
        ]);
      };

      it('does not block confirm without overrides (line skipped as before)', async () => {
        setup();
        const res = await service.confirmReceipt(5);
        expect(res.receipt.status).toBe(GoodsReceiptStatus.COMPLETED);
      });

      it('keeps the strict check when quantities are overridden', async () => {
        setup();
        await expect(service.confirmReceipt(5, { items: [{ id: 500, quantity: 4 }] } as any))
          .rejects.toThrow('Không xác định được số lượng còn lại');
      });
    });

    it.each([
      [POStatus.CONFIRMED],
      [POStatus.ORDERED],
      [POStatus.PARTIAL_DELIVERED],
    ])('allows confirmReceipt when linked PO is in %s', async (poStatus) => {
      const po = { id: 10, status: poStatus, supplier_id: 1, total_amount: 0, items: [{ id: 1, material_id: 1, quantity: 10 }] };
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

    it.each([0, -2])(
      'blocks createDraftReceipt when linked PO item quantity is %s',
      async (qty) => {
        mockPoRepo.findOne.mockResolvedValue({
          id: 55,
          status: POStatus.ORDERED,
          items: [{ id: 1, material_id: 1, quantity: 10 }],
        });
        await expect(
          service.createDraftReceipt({ po_id: 55, items: [{ po_item_id: 1, quantity: qty }] }),
        ).rejects.toThrow(BadRequestException);
        expect(mockReceiptRepo.save).not.toHaveBeenCalled();
      },
    );

    it('blocks createDraftReceipt when PO receipt exceeds remaining PO quantity and allows exact remaining', async () => {
      const po = {
        id: 55,
        status: POStatus.PARTIAL_DELIVERED,
        items: [{ id: 1, material_id: 1, quantity: 10 }],
      };
      mockPoRepo.findOne.mockResolvedValue(po);
      mockReceiptRepo.find.mockResolvedValue([
        { id: 11, status: GoodsReceiptStatus.COMPLETED, items: [{ po_item_id: 1, quantity: 7 }] },
      ]);
      mockReceiptRepo.create = jest.fn((d) => ({ id: 99, ...d }));
      mockReceiptItemRepo.create = jest.fn((d) => d);

      await expect(
        service.createDraftReceipt({ po_id: 55, items: [{ po_item_id: 1, quantity: 4 }] }),
      ).rejects.toThrow(BadRequestException);
      expect(mockReceiptRepo.save).not.toHaveBeenCalled();

      const created = await service.createDraftReceipt({
        po_id: 55,
        items: [{ po_item_id: 1, quantity: 3 }],
      });
      expect(created.status).toBe(GoodsReceiptStatus.DRAFT);
      expect(mockReceiptRepo.save).toHaveBeenCalled();
    });

    it.each([0, -3])(
      'blocks confirmReceipt with data.items when quantity is %s',
      async (qty) => {
        const po = { id: 10, status: POStatus.ORDERED, supplier_id: 1, items: [{ id: 1, material_id: 1, quantity: 10 }] };
        mockReceiptRepo.findOne.mockResolvedValue({
          id: 12,
          code: 'PNK-012',
          po_id: 10,
          status: GoodsReceiptStatus.DRAFT,
          items: [{ id: 100, material_id: 1, po_item_id: 1, quantity: 5 }],
          purchase_order: po,
        });

        await expect(
          service.confirmReceipt(12, { items: [{ id: 100, quantity: qty }] }),
        ).rejects.toThrow(BadRequestException);
        expect(mockStockRepo.save).not.toHaveBeenCalled();
        expect(mockReceiptRepo.save).not.toHaveBeenCalled();
      },
    );

    it('blocks confirmReceipt with data.items exceeding remaining PO quantity and allows exact remaining', async () => {
      const po = {
        id: 10,
        status: POStatus.PARTIAL_DELIVERED,
        supplier_id: 1,
        total_amount: 0,
        items: [{ id: 1, material_id: 1, quantity: 10 }],
      };
      const receipt = {
        id: 13,
        code: 'PNK-013',
        po_id: 10,
        status: GoodsReceiptStatus.DRAFT,
        shipping_fee: 0,
        items: [{ id: 100, material_id: 1, po_item_id: 1, quantity: 2 }],
        purchase_order: po,
      };
      mockReceiptRepo.findOne.mockResolvedValue(receipt);
      mockPoRepo.findOne.mockResolvedValue(po);
      mockReceiptRepo.find.mockResolvedValue([
        { id: 9, po_id: 10, status: GoodsReceiptStatus.COMPLETED, items: [{ po_item_id: 1, quantity: 7 }] },
      ]);

      await expect(
        service.confirmReceipt(13, { items: [{ id: 100, quantity: 4 }] }),
      ).rejects.toThrow(BadRequestException);
      expect(mockStockRepo.save).not.toHaveBeenCalled();

      const res = await service.confirmReceipt(13, { items: [{ id: 100, quantity: 3 }] });
      expect(res.receipt.status).toBe(GoodsReceiptStatus.COMPLETED);
      expect(mockStockRepo.save).toHaveBeenCalled();
    });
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

    it('requires a dedicated action to change a goods issue status', async () => {
      mockGoodsIssueRepo.findOne.mockResolvedValue({
        id: 17, status: GoodsIssueStatus.DRAFT, pfo_id: null, po_id: null, items: [],
      });
      await expect(service.updateGoodsIssue(17, { status: GoodsIssueStatus.CONFIRMED }))
        .rejects.toThrow(BadRequestException);
      expect(mockGoodsIssueRepo.save).not.toHaveBeenCalled();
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

  describe('P0-INV-FIX: unified outsourcing issue, lock order, and per-order receipts', () => {
    it('createConfirmedProductionIssue (OUTSOURCING) executes adjustStock + adjustSupplierStock(RECEIVE_NPL) + finance expense', async () => {
      const lockOrder: string[] = [];
      const txStockRepo: any = {
        findOne: jest.fn(async () => {
          lockOrder.push('STOCK');
          return { item_type: 'MATERIAL', item_id: 50, warehouse_code: 'KHO_NPL', quantity: 200 };
        }),
        create: jest.fn((d: any) => ({ ...d })),
        save: jest.fn(async (d: any) => d),
        find: jest.fn(async () => [{ warehouse_code: 'KHO_NPL', quantity: 140 }]),
      };
      const txMaterialRepo: any = {
        findOne: jest.fn(async ({ where, lock }: any) => {
          if (lock) lockOrder.push(`MASTER:MATERIAL:${where.id}`);
          return { id: where.id, code: 'NPL-50', cost_price: 20000, quantity_in_stock: 200 };
        }),
        update: jest.fn(async () => ({ affected: 1 })),
      };
      const txHistoryRepo: any = {
        create: jest.fn((d: any) => ({ ...d })),
        save: jest.fn(async (d: any) => ({ id: 1, ...d })),
      };
      const txGiRepo: any = {
        findOne: jest.fn(async () => null),
        create: jest.fn((d: any) => ({ ...d })),
        save: jest.fn(async (d: any) => ({ id: 300, ...d })),
      };
      const txGiItemRepo: any = {
        create: jest.fn((d: any) => ({ ...d })),
        save: jest.fn(async (items: any[]) => items),
      };
      const txSupStockRepo: any = {
        findOne: jest.fn(async () => null),
        create: jest.fn((d: any) => ({ ...d })),
        save: jest.fn(async (d: any) => d),
      };
      const txSupTxRepo: any = {
        create: jest.fn((d: any) => ({ ...d })),
        save: jest.fn(async (d: any) => d),
      };
      const txSupplierRepo: any = {
        findOne: jest.fn(async () => ({ id: 5, name: 'Xưởng Gia Công Demo' })),
      };

      const txManager: any = {
        findOne: jest.fn(async () => ({ id: 25, status: PfoStatus.MATERIAL_PREP, sales_order_id: 88 })),
        update: jest.fn(async () => ({ affected: 1 })),
        getRepository: jest.fn((entity: any) => {
          const name = entity?.name || '';
          if (name === 'InventoryStock') return txStockRepo;
          if (name === 'Material') return txMaterialRepo;
          if (name === 'Product') return { findOne: jest.fn() };
          if (name === 'StockHistory') return txHistoryRepo;
          if (name === 'GoodsIssue') return txGiRepo;
          if (name === 'GoodsIssueItem') return txGiItemRepo;
          if (name === 'SupplierStock') return txSupStockRepo;
          if (name === 'SupplierTransaction') return txSupTxRepo;
          if (name === 'Supplier') return txSupplierRepo;
          throw new Error(`Unexpected repo ${name}`);
        }),
      };

      mockPlanningService.findOne.mockResolvedValueOnce({
        id: 25,
        code: 'PFO-25',
        sales_order: { order_code: 'SO-25', items: [{ quantity: 10 }] },
      });

      const gi = await service.createConfirmedProductionIssue(
        {
          productionOrderId: 1,
          productionOrderCode: 'LSX-GC-01',
          pfoId: 25,
          supplierId: 5,
          type: GoodsIssueType.OUTSOURCING,
          updatedBy: 'Planner Demo',
          items: [{ material_id: 50, quantity: 60 }],
        },
        txManager,
      );

      expect(gi?.status).toBe(GoodsIssueStatus.CONFIRMED);
      // Lock order is strictly Master before Stock
      expect(lockOrder).toEqual(['MASTER:MATERIAL:50', 'STOCK']);
      // Supplier stock credited with RECEIVE_NPL
      expect(txSupStockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ supplier_id: 5, material_id: 50, quantity: 60 }),
      );
      expect(txSupTxRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          supplier_id: 5,
          material_id: 50,
          type: 'RECEIVE_NPL',
          quantity: 60,
          reference_code: 'PXK-LSX-GC-01',
        }),
      );
      // Finance expense GOODS_ISSUE_NPL recorded
      expect(mockFinanceService.createTransaction).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'EXPENSE',
          amount: 1200000,
          reference_code: 'PXK-LSX-GC-01',
          reference_type: 'GOODS_ISSUE_NPL',
        }),
        txManager,
      );
    });

    it('findReceiptsAndImportsForProductionOrder excludes already-linked receipts and drops loose note substring matching', async () => {
      const qb: any = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([
          {
            id: 77,
            code: 'PNK-01',
            status: GoodsReceiptStatus.COMPLETED,
            items: [{ product_id: 10, quantity: 50 }],
          },
          {
            id: 78,
            code: 'PNK-02',
            status: GoodsReceiptStatus.COMPLETED,
            items: [{ product_id: 10, quantity: 50 }],
          },
        ]),
      };
      mockPoRepo.find = jest.fn().mockResolvedValue([{ id: 9, pfo_id: 5 }]);
      mockReceiptRepo.createQueryBuilder = jest.fn().mockReturnValue(qb);
      mockHistoryRepo.find = jest.fn().mockResolvedValue([]);

      const res = await service.findReceiptsAndImportsForProductionOrder({
        productionOrderId: 2,
        productionOrderCode: 'LSX-01',
        productId: 10,
        pfoId: 5,
        excludeReceiptIds: [77],
      });

      expect(res.completedReceipts.map((r) => r.id)).toEqual([78]);
      // Ensure ID-based filtering (items.production_order_id, r.production_order_id, r.pfo_id, r.po_id) with NO loose ILIKE note filter
      expect(qb.andWhere).toHaveBeenCalledTimes(1);
      const [whereSql, whereParams] = qb.andWhere.mock.calls[0];
      expect(whereSql).toContain('items.production_order_id = :productionOrderId');
      expect(whereSql).toContain('r.po_id IN (:...poIds)');
      expect(whereSql).not.toContain('ILIKE');
      expect(whereSql).toContain('r.note ~* :legacyOrderCodePattern');
      expect(whereParams).toEqual({
        productionOrderId: 2, pfoId: 5, poIds: [9],
        legacyOrderCodePattern: '(^|[^A-Za-z0-9_-])LSX-01([^A-Za-z0-9_-]|$)',
      });

      // A standalone order uses its ID and the same bounded token matcher.
      mockPoRepo.find.mockResolvedValueOnce([]);
      qb.getMany.mockResolvedValueOnce([]);
      mockReceiptRepo.createQueryBuilder.mockClear();
      qb.andWhere.mockClear();
      const standalone = await service.findReceiptsAndImportsForProductionOrder({
        productionOrderId: 3,
        productionOrderCode: 'LSX-01',
        productId: 10,
        pfoId: null,
        excludeReceiptIds: [],
      });
      expect(standalone.completedReceipts).toEqual([]);
      expect(qb.andWhere).toHaveBeenCalledTimes(1);
      expect(qb.andWhere.mock.calls[0][0]).not.toContain('ILIKE');
      expect(qb.andWhere.mock.calls[0][0]).toContain('r.note ~* :legacyOrderCodePattern');
      expect(qb.andWhere.mock.calls[0][1]).toEqual({
        productionOrderId: 3, legacyOrderCodePattern: '(^|[^A-Za-z0-9_-])LSX-01([^A-Za-z0-9_-]|$)',
      });
    });
  });

  describe('GOLIVE-FIX9: 32-02, 32-06A, 32-09', () => {
    it('32-02: createPurchaseReceiptDraft subtracts STOCK_CONFIRMED/COMPLETED vendor returns (10 received - 4 returned => max 4 replacement)', async () => {
      const poRepo = { findOne: jest.fn().mockResolvedValue({ id: 55, status: POStatus.PARTIAL_DELIVERED, supplier_id: 31 }) };
      const line = { id: 1, material_id: 11, quantity: '10.00', material: { code: 'DEMO-11' } };
      const receiptRepo = {
        find: jest.fn().mockResolvedValue([
          { id: 101, po_id: 55, status: GoodsReceiptStatus.COMPLETED, items: [{ po_item_id: 1, material_id: 11, quantity: '10.00' }] },
        ]),
        create: jest.fn((data) => data),
        save: jest.fn(),
      };
      const receiptItemRepo = { create: jest.fn((data) => data), save: jest.fn() };
      const returnItemRepo = {
        find: jest.fn().mockResolvedValue([
          { id: 201, po_item_id: 1, quantity: '4.00', purchase_return: { return_type: 'VENDOR_RETURN', status: 'STOCK_CONFIRMED' } },
          // DRAFT return must NOT free up receipt capacity
          { id: 202, po_item_id: 1, quantity: '2.00', purchase_return: { return_type: 'VENDOR_RETURN', status: 'DRAFT' } },
        ]),
      };
      const repositories = new Map<Function, object>([
        [PurchaseOrder, poRepo],
        [PurchaseOrderItem, { find: jest.fn().mockResolvedValue([line]) }],
        [GoodsReceipt, receiptRepo],
        [GoodsReceiptItem, receiptItemRepo],
        [PurchaseReturnItem, returnItemRepo],
      ]);
      mockPoRepo.manager = {
        transaction: jest.fn((run) => run({ getRepository: (entity) => repositories.get(entity) })),
      };

      await expect(
        service.createPurchaseReceiptDraft(55, { items: [{ po_item_id: 1, quantity: 4.01 }] }),
      ).rejects.toThrow(BadRequestException);
      expect(receiptRepo.save).not.toHaveBeenCalled();

      const draft = await service.createPurchaseReceiptDraft(55, {
        items: [{ po_item_id: 1, quantity: 4 }],
        note: 'Nhập bù hàng trả NCC',
      });
      expect(receiptRepo.save).toHaveBeenCalledWith(draft);
      expect(receiptItemRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ po_item_id: 1, material_id: 11, quantity: 4 }),
      );
    });

    it('32-06A: confirmReceipt on a child PO with shipping_fee updates parent pooled PO total_amount', async () => {
      const childPo = {
        id: 201,
        po_code: 'PO-CHILD-1',
        status: POStatus.ORDERED,
        supplier_id: 1,
        parent_po_id: 200,
        total_amount: 100000,
        vat_rate: 0,
        vat_basis: 'POST_VAT',
        items: [{ id: 1, material_id: 10, quantity: 10, unit_price: 10000 }],
      };
      const siblingPo = { id: 202, po_code: 'PO-CHILD-2', status: POStatus.ORDERED, parent_po_id: 200, total_amount: 200000 };
      const parentPo = {
        id: 200,
        po_code: 'PO-POOL-200',
        type: POType.POOLED,
        status: POStatus.ORDERED,
        total_amount: 300000,
        child_pos: [childPo, siblingPo],
      };
      const receipt = {
        id: 500,
        code: 'PNK-500',
        po_id: 201,
        status: GoodsReceiptStatus.DRAFT,
        shipping_fee: 0,
        purchase_order: childPo,
        items: [{ id: 501, po_item_id: 1, material_id: 10, quantity: 10 }],
      };

      const savedPos: any[] = [];
      mockReceiptRepo.findOne.mockResolvedValue(receipt);
      mockPoRepo.findOne.mockImplementation(async ({ where }: any) => {
        if (where?.id === 201) return childPo;
        if (where?.id === 200) return parentPo;
        return null;
      });
      mockPoRepo.save.mockImplementation(async (po: any) => {
        savedPos.push({ id: po.id, total_amount: po.total_amount });
        return po;
      });
      mockPoItemRepo.findOne.mockResolvedValue({ id: 1, material_id: 10, quantity: 10, unit_price: 10000 });
      (service as any).updatePODeliveryStatus = jest.fn().mockResolvedValue(undefined);

      await service.confirmReceipt(500, { shipping_fee: 25000 }, 'KHO_NPL', 'kho01');

      expect(childPo.total_amount).toBe(125000);
      expect(parentPo.total_amount).toBe(325000);
      expect(savedPos).toEqual(
        expect.arrayContaining([
          { id: 201, total_amount: 125000 },
          { id: 200, total_amount: 325000 },
        ]),
      );
    });

    it('32-09: saves DELIVERED only when every line is fully received net of vendor returns', async () => {
      const po = {
        id: 61, status: POStatus.ORDERED,
        items: [{ id: 611, quantity: 5 }, { id: 612, quantity: 3 }],
      };
      mockPoRepo.findOne.mockResolvedValue(po);
      const first = { items: [{ po_item_id: 611, quantity: 6 }, { po_item_id: 612, quantity: 3 }] };
      mockReceiptRepo.find.mockResolvedValueOnce([first]).mockResolvedValueOnce([
        first, { items: [{ po_item_id: 612, quantity: 1 }] },
      ]);
      (service as any).purchaseReturnItemRepo = {
        find: jest.fn().mockResolvedValue([{
          po_item_id: 612, quantity: 1, purchase_return: { return_type: 'VENDOR_RETURN', status: 'COMPLETED' },
        }]),
      };
      await service.updatePODeliveryStatus(61);
      expect(mockPoRepo.save).toHaveBeenLastCalledWith(expect.objectContaining({ status: POStatus.PARTIAL_DELIVERED }));
      mockPoRepo.save.mockClear();
      await service.updatePODeliveryStatus(61);
      expect(mockPoRepo.save).toHaveBeenCalledWith(expect.objectContaining({ id: 61, status: POStatus.DELIVERED }));
    });

    it('32-09: updatePODeliveryStatus drops 95% tolerance and reverts to ORDERED when netReceived becomes 0', async () => {
      const po = { id: 60, status: POStatus.ORDERED, items: [{ id: 601, quantity: 100 }] };
      let currentReceived = 96;
      let currentReturned = 0;

      mockPoRepo.findOne.mockImplementation(async () => po);
      mockReceiptRepo.find.mockImplementation(async () => [
        { id: 1, po_id: 60, status: GoodsReceiptStatus.COMPLETED, items: [{ po_item_id: 601, quantity: currentReceived }] },
      ]);
      const mockReturnItemRepo = {
        find: jest.fn(async () =>
          currentReturned > 0
            ? [{ po_item_id: 601, quantity: currentReturned, purchase_return: { return_type: 'VENDOR_RETURN', status: 'STOCK_CONFIRMED' } }]
            : [],
        ),
      };
      (service as any).purchaseReturnItemRepo = mockReturnItemRepo;

      // 96 / 100 must be PARTIAL_DELIVERED (no 95% tolerance)
      await service.updatePODeliveryStatus(60);
      expect(po.status).toBe(POStatus.PARTIAL_DELIVERED);

      // 100 / 100 => DELIVERED
      currentReceived = 100;
      await service.updatePODeliveryStatus(60);
      expect(po.status).toBe(POStatus.DELIVERED);

      // 100 received - 100 returned = 0 => reverts from DELIVERED to ORDERED
      currentReturned = 100;
      await service.updatePODeliveryStatus(60);
      expect(po.status).toBe(POStatus.ORDERED);

      // 40 received - 40 returned from PARTIAL_DELIVERED => reverts to ORDERED
      po.status = POStatus.PARTIAL_DELIVERED;
      currentReceived = 40;
      currentReturned = 40;
      await service.updatePODeliveryStatus(60);
      expect(po.status).toBe(POStatus.ORDERED);

      // CONFIRMED with 0 received keeps CONFIRMED
      po.status = POStatus.CONFIRMED;
      currentReceived = 0;
      currentReturned = 0;
      await service.updatePODeliveryStatus(60);
      expect(po.status).toBe(POStatus.CONFIRMED);

      // CANCELLED is never overwritten
      po.status = POStatus.CANCELLED;
      currentReceived = 100;
      currentReturned = 0;
      await service.updatePODeliveryStatus(60);
      expect(po.status).toBe(POStatus.CANCELLED);
    });
  });
});
