import { parseSupplierAction } from '../supplier-action.dto';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PurchasingService } from '../purchasing.service';
import { PurchaseOrder, POStatus, POType } from '../entities/purchase-order.entity';
import { PurchaseOrderItem } from '../entities/purchase-order-item.entity';
import { GoodsReceipt, GoodsReceiptStatus } from '../../inventory/entities/goods-receipt.entity';
import { GoodsIssue, GoodsIssueStatus } from '../../inventory/entities/goods-issue.entity';
import { GoodsIssueItem } from '../../inventory/entities/goods-issue-item.entity';
import { QualityInspection, QCStatus } from '../../qc/quality-inspection.entity';
import { QCDefectItem } from '../../qc/qc-defect-item.entity';
import { QCService } from '../../qc/qc.service';

describe('PurchasingService PO Lifecycle, Status & Goods Receipts (TEST-COV8)', () => {
  let service: PurchasingService;
  let mockPoRepo: any;
  let mockPoItemRepo: any;
  let mockGrRepo: any;
  let mockGiRepo: any;
  let mockGiItemRepo: any;
  let mockQcRepo: any;
  let mockPlanRepo: any;
  let mockInventoryService: any;
  let mockProductsService: any;
  let mockPlanningService: any;
  let mockSystemService: any;
  let mockPurchaseReturnsService: any;

  beforeEach(() => {
    mockPoItemRepo = {
      findBy: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (items) => items),
    };
    mockGrRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      findOneOrFail: jest.fn().mockResolvedValue({ id: 901, status: GoodsReceiptStatus.COMPLETED }),
      find: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue({ affected: 0 }),
    };
    mockGiRepo = {
      find: jest.fn().mockResolvedValue([]),
      delete: jest.fn().mockResolvedValue({ affected: 0 }),
    };
    mockGiItemRepo = {
      delete: jest.fn().mockResolvedValue({ affected: 0 }),
    };
    mockQcRepo = {
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => ({ id: 500, ...d })),
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
    };
    mockPlanRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
    };

    const requests = new Map();
    const manager: any = {
      transaction: (cb: any) => cb(manager),
      connection: { options: { type: 'postgres' } },
      query: jest.fn(),
      getRepository: jest.fn((entity: any) => {
        if (entity?.name === 'PortalWriteRequest') return {
          findOneBy: ({ key_hash }) => requests.get(key_hash),
          insert: row => requests.set(row.key_hash, structuredClone(row)),
        };
        if (entity === PurchaseOrder) return mockPoRepo;
        if (entity === PurchaseOrderItem) return mockPoItemRepo;
        if (entity === GoodsReceipt || entity === 'GoodsReceipt') return mockGrRepo;
        if (entity === GoodsIssue) return mockGiRepo;
        if (entity === GoodsIssueItem) return mockGiItemRepo;
        if (entity === QualityInspection || entity === 'QualityInspection') return mockQcRepo;
        if (entity === QCDefectItem) return { find: jest.fn().mockResolvedValue([]) };
        if (entity === 'ProductionFulfillmentOrder' || entity?.name === 'ProductionFulfillmentOrder') return mockPlanRepo;
        return {};
      }),
    };
    mockPoRepo = {
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (po) => ({ id: po.id ?? 1, ...po })),
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      manager: {
        ...manager,
        transaction: jest.fn(async (cb: any) => cb(manager)),
      },
    };
    mockQcRepo.manager = mockPoRepo.manager;

    mockInventoryService = {
      createPurchaseReceiptDraft: jest.fn().mockResolvedValue({ id: 801, code: 'PNK-DRAFT-1' }),
      createDraftReceipt: jest.fn().mockResolvedValue({ id: 901, code: 'PNK-901' }),
      confirmReceipt: jest.fn().mockResolvedValue({
        message: 'OK',
        receipt: { id: 901, status: GoodsReceiptStatus.COMPLETED },
      }),
    };

    mockProductsService = {
      findOneBySku: jest.fn().mockResolvedValue(null),
    };

    mockPlanningService = {
      syncPoPrices: jest.fn().mockResolvedValue(undefined),
      checkAndUpdatePfoStatus: jest.fn().mockResolvedValue(undefined),
    };

    mockSystemService = {
      getValue: jest.fn().mockResolvedValue('false'),
    };

    mockPurchaseReturnsService = {
      getPurchaseReversalBalance: jest.fn().mockResolvedValue({
        po_code: 'PO-01',
        can_cancel_after_reversal: true,
        blocking_reasons: [],
      }),
    };

    service = new PurchasingService(
      mockPoRepo,
      mockPoItemRepo,
      mockGrRepo,
      mockInventoryService,
      mockProductsService,
      {} as any,
      mockPlanningService,
      mockPlanRepo,
      mockSystemService,
      mockPurchaseReturnsService,
    );
  });

  describe('createPO & basic lookups', () => {
    it.each([undefined, null, '', '  '])('rejects missing or blank po_code (%p)', async po_code => {
      await expect(service.createPO({ supplier_id: 3, po_code })).rejects.toMatchObject({
        status: 400, message: 'Vui lòng nhập mã đơn mua hàng',
      });
    });

    it('creates a DRAFT PO with calculated total_amount and zero paid_amount', async () => {
      const result = await service.createPO({
        po_code: 'PO-TEST-01',
        supplier_id: 3,
        note: 'Đơn mua NPL Test 01',
        items: [
          { pfo_id: 10, material_id: 5, quantity: 10, unit_price: 20000, description: 'Vải A' },
          { pfo_id: 10, material_id: 6, quantity: 0, unit_price: 15000, description: 'Chỉ B' },
        ],
      });

      expect(result.status).toBe(POStatus.DRAFT);
      expect(result.paid_amount).toBe(0);
      expect(result.total_amount).toBe(200000);
      expect(result.uuid).toBeTruthy();
      expect(result.items).toHaveLength(2);
      expect(result.items[0].subtotal).toBe(200000);
      expect(result.items[1].subtotal).toBe(0);
    });

    it('creates a DRAFT PO with total_amount 0 when items are omitted', async () => {
      const result = await service.createPO({ po_code: 'PO-EMPTY', supplier_id: 3 });

      expect(result.status).toBe(POStatus.DRAFT);
      expect(result.total_amount).toBe(0);
      expect(result.items).toEqual([]);
    });

    it('getAllPOs: no params keeps legacy relations and no where', async () => {
      mockPoRepo.find.mockClear();
      mockPoRepo.find.mockResolvedValue([]);
      await service.getAllPOs();
      const arg = mockPoRepo.find.mock.calls[0][0];
      expect(arg.relations).toEqual(['supplier', 'items', 'items.material', 'items.product', 'items.print_design', 'pfo', 'pfo.sales_order', 'pfo.sales_order.customer']);
      expect(arg.where).toBeUndefined();
      expect(arg.order).toEqual({ created_at: 'DESC' });
    });

    it('getAllPOs: lite drops items; filters status and supplier_id; bad values give 400', async () => {
      mockPoRepo.find.mockClear();
      mockPoRepo.find.mockResolvedValue([]);
      await service.getAllPOs({ lite: true, status: ['SENT', 'DELIVERED'], supplier_id: 7 });
      const arg = mockPoRepo.find.mock.calls[0][0];
      expect(arg.relations.some((r: string) => r.startsWith('items'))).toBe(false);
      expect(arg.relations).toContain('supplier');
      expect(arg.where.supplier_id).toBe(7);
      expect(arg.where.status).toBeDefined();
      await expect(service.getAllPOs({ status: ['NOPE'] })).rejects.toThrow(/không hợp lệ/);
      await expect(service.getAllPOs({ supplier_id: Number.NaN })).rejects.toThrow(/không hợp lệ/);
    });

    it('delegates getAllPOs, getPOByCode, getPOById, and createGoodsReceiptDraft', async () => {
      mockPoRepo.find.mockResolvedValue([{ id: 1, po_code: 'PO-01' }]);
      mockPoRepo.findOne.mockResolvedValue({ id: 1, po_code: 'PO-01' });

      expect(await service.getAllPOs()).toEqual([{ id: 1, po_code: 'PO-01' }]);
      expect(await service.getPOByCode('PO-01')).toEqual({ id: 1, po_code: 'PO-01' });
      expect(await service.getPOById(1)).toEqual({ id: 1, po_code: 'PO-01' });

      const draft = await service.createGoodsReceiptDraft(1, { items: [{ po_item_id: 10, quantity: 5 }] } as any);
      expect(mockInventoryService.createPurchaseReceiptDraft).toHaveBeenCalledWith(1, {
        items: [{ po_item_id: 10, quantity: 5 }],
      });
      expect(draft).toEqual({ id: 801, code: 'PNK-DRAFT-1' });
    });
  });

  describe('getPODetail', () => {
    it('returns null when PO does not exist', async () => {
      mockPoRepo.findOne.mockResolvedValue(null);
      expect(await service.getPODetail(999)).toBeNull();
    });

    it('recovers missing product by SKU in description and enriches MRP/outsourcing quantities from PFO', async () => {
      mockPoRepo.findOne.mockResolvedValue({
        id: 20,
        po_code: 'PO-20',
        items: [
          {
            id: 1,
            pfo_id: 7,
            material_id: 12,
            description: 'Vải test',
            raw_quantity: 0,
            wastage_rate: 0,
            total_quantity: 0,
          },
          {
            id: 2,
            pfo_id: 7,
            material_id: null,
            product_id: null,
            product: null,
            description: 'Gia công áo (SP-TEST-01)',
            raw_quantity: 0,
            total_quantity: 0,
          },
        ],
      });
      mockProductsService.findOneBySku.mockResolvedValue({ id: 88, sku: 'SP-TEST-01', name: 'Áo Test' });
      mockPlanRepo.find.mockResolvedValue([
        {
          id: 7,
          mrp_data: JSON.stringify([
            { material_id: 12, gross_raw: 100, wastage_percent: 5, gross_requirement: 105 },
          ]),
          outsourcing_data: [{ product_sku: 'SP-TEST-01', quantity: 50 }],
        },
      ]);

      const detail = await service.getPODetail(20);

      expect(mockProductsService.findOneBySku).toHaveBeenCalledWith('SP-TEST-01');
      expect(detail.items[0]).toMatchObject({ raw_quantity: 100, wastage_rate: 5, total_quantity: 105 });
      expect(detail.items[1]).toMatchObject({ product_id: 88, raw_quantity: 50, total_quantity: 50 });
    });
  });

  describe('updatePO (status transitions, item recalculation, parent pooled sync, supplier guard)', () => {
    it('throws NotFoundException when updating a non-existent PO', async () => {
      mockPoRepo.findOne.mockResolvedValue(null);
      await expect(service.updatePO(404, { note: 'Updated' })).rejects.toThrow(NotFoundException);
    });

    it('updates PO items and totals before ordering through the status action', async () => {
      const po = {
        id: 30,
        po_code: 'PO-30',
        pfo_id: 77,
        parent_po_id: 90,
        status: POStatus.CONFIRMED,
        total_amount: 100000,
        items: [{ id: 301, quantity: 10, unit_price: 10000, subtotal: 100000 }],
      };
      const parentPo = {
        id: 90,
        child_pos: [{ id: 30, total_amount: 259200 }, { id: 31, total_amount: 60000 }],
        total_amount: 160000,
      };
      mockPoRepo.findOne
        .mockResolvedValueOnce(po)
        .mockResolvedValueOnce(po)
        .mockResolvedValueOnce(parentPo)
        .mockResolvedValueOnce(po);

      const saved = await service.updatePO(30, {
        note: 'Đã đặt hàng NCC Test 01',
        vat_rate: 8,
        items: [{ id: 301, quantity: 12, unit_price: 20000 }],
      });

      expect(saved.status).toBe(POStatus.CONFIRMED);
      await expect(service.transitionPO(30, POStatus.ORDERED)).resolves.toMatchObject({ status: POStatus.ORDERED });
      expect(saved.total_amount).toBe(259200);
      expect(saved.vat_rate).toBe(8);
      expect(parentPo.total_amount).toBe(319200);
      expect(mockPlanningService.syncPoPrices).toHaveBeenCalledWith(77);
      expect(mockPlanningService.checkAndUpdatePfoStatus).toHaveBeenCalledWith(77);
    });

    it('allows changing supplier_id on OUTSOURCING PO when no material goods issue exists', async () => {
      const po = {
        id: 35,
        po_code: 'PO-35',
        pfo_id: 12,
        type: POType.OUTSOURCING,
        supplier_id: 5,
        items: [],
      };
      mockPoRepo.findOne
        .mockResolvedValueOnce({ id: 35, pfo_id: 12 })
        .mockResolvedValueOnce(po)
        .mockResolvedValueOnce(po);
      mockGiRepo.find.mockResolvedValue([]);

      const renew = jest.spyOn(service, 'renewPortalLink').mockResolvedValue({ uuid: 'demo', expires_at: null });
      const saved = await service.updatePO(35, { supplier_id: 6 });

      expect(renew).toHaveBeenCalledWith(35, mockPoRepo, saved);
      expect(saved.supplier).toEqual({ id: 6 });
      expect(mockPoRepo.save).toHaveBeenCalled();
    });
  });

  describe('remove & batchDelete', () => {
    it('throws NotFoundException when removing non-existent PO', async () => {
      mockPoRepo.findOne.mockResolvedValue(null);
      await expect(service.remove(999)).rejects.toThrow(NotFoundException);
    });

    it('blocks remove when cancel reversal guard is enabled and balance is not reversible', async () => {
      mockPoRepo.findOne.mockResolvedValue({ id: 40, po_code: 'PO-40', status: POStatus.CONFIRMED });
      mockSystemService.getValue.mockResolvedValue('true');
      mockPurchaseReturnsService.getPurchaseReversalBalance.mockResolvedValue({
        po_code: 'PO-40',
        can_cancel_after_reversal: false,
        blocking_reasons: ['Còn phiếu nhập kho chưa đảo'],
      });

      await expect(service.remove(40)).rejects.toThrow(BadRequestException);
      expect(mockPoRepo.delete).not.toHaveBeenCalled();
    });

    it('unlinks child POs and deletes PO when removal is allowed', async () => {
      mockPoRepo.findOne.mockResolvedValue({ id: 41, po_code: 'PO-41', status: POStatus.DRAFT });

      await service.remove(41);

      expect(mockPoRepo.update).toHaveBeenCalledWith({ parent_po_id: 41 }, { parent_po_id: null });
      expect(mockPoRepo.delete).toHaveBeenCalledWith(41);
    });

    it('batchDelete deletes only DRAFT POs and skips non-DRAFT or missing POs', async () => {
      mockPoRepo.findOne
        .mockResolvedValueOnce({ id: 1, po_code: 'PO-1', status: POStatus.DRAFT })
        .mockResolvedValueOnce({ id: 1, po_code: 'PO-1', status: POStatus.DRAFT })
        .mockResolvedValueOnce({ id: 2, po_code: 'PO-2', status: POStatus.ORDERED })
        .mockResolvedValueOnce(null);

      const res = await service.batchDelete([1, 2, 3]);

      expect(res).toEqual({ deletedCount: 1, skipped: [
        { id: 2, po_code: 'PO-2', reason: 'PO không còn ở trạng thái nháp' },
        { id: 3, reason: 'PO không tồn tại' },
      ] });
      expect(mockPoRepo.delete).toHaveBeenCalledTimes(1);
      expect(mockPoRepo.delete).toHaveBeenCalledWith(1);
    });
  });

  describe('createGoodsReceipt (short, over, zero, and invalid quantities)', () => {
    it('checks the request ID under the lock and replays without creating or confirming another receipt', async () => {
      const po = {
        id: 50, po_code: 'PO-50', status: POStatus.ORDERED,
        items: [{ id: 501, material_id: 9, quantity: 100 }],
      };
      mockPoRepo.findOne.mockResolvedValue(po);
      const receipt = { id: 901, status: GoodsReceiptStatus.COMPLETED };
      const payload = { client_request_id: 'po-receipt-demo', items: [{ po_item_id: 501, quantity: 10 }] };
      const first = await service.createGoodsReceipt(50, payload);
      expect(mockPoRepo.manager.query.mock.invocationCallOrder[0])
        .toBeLessThan(mockGrRepo.findOne.mock.invocationCallOrder[0]);
      expect(mockGrRepo.update).toHaveBeenCalledWith(receipt.id, {
        client_request_id: payload.client_request_id,
        client_request_fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
      });
      const [, request] = mockGrRepo.update.mock.calls[0];
      mockGrRepo.findOne.mockResolvedValue({ ...receipt, ...request });
      await expect(service.createGoodsReceipt(50, payload)).resolves.toMatchObject({ id: first.id });
      await expect(service.createGoodsReceipt(50, { ...payload, items: [{ po_item_id: 501, quantity: 11 }] }))
        .rejects.toMatchObject({ status: 409 });
      await expect(service.createGoodsReceipt(50, { items: payload.items })).rejects.toMatchObject({ status: 400 });
      expect(mockInventoryService.createDraftReceipt).toHaveBeenCalledTimes(1);
      expect(mockInventoryService.confirmReceipt).toHaveBeenCalledTimes(1);
    });

    it('accepts partial/short receipt (received < ordered) on PARTIAL_DELIVERED PO inside transaction with PO lock', async () => {
      const po = {
        id: 50,
        po_code: 'PO-50',
        status: POStatus.PARTIAL_DELIVERED,
        items: [{ id: 501, material_id: 9, product_id: null, quantity: 100 }],
      };
      mockPoRepo.findOne
        .mockResolvedValueOnce(po)
        .mockResolvedValueOnce(po)
        .mockResolvedValueOnce({ ...po, status: POStatus.PARTIAL_DELIVERED });

      const result = await service.createGoodsReceipt(50, {
        client_request_id: 'golive-createGoodsReceipt-1',
        code: 'PNK-SHORT-50',
        items: [{ po_item_id: 501, quantity: 40 }],
      });

      expect(mockPoRepo.findOne).toHaveBeenCalledWith({
        where: { id: 50 },
        lock: { mode: 'pessimistic_write' },
      });
      expect(mockInventoryService.createDraftReceipt).toHaveBeenCalledWith(
        expect.objectContaining({
          po_id: 50,
          code: 'PNK-SHORT-50',
          items: [{ po_item_id: 501, material_id: 9, product_id: null, quantity: 40 }],
          note: 'Nhập từ PO PO-50',
        }),
        expect.anything(),
      );
      expect(mockInventoryService.confirmReceipt).toHaveBeenCalledWith(
        901,
        { actual_receive_date: undefined, shipping_fee: undefined, delivery_note_url: undefined },
        'KHO_NPL',
        undefined,
        expect.anything(),
      );
      expect(result.status).toBe(GoodsReceiptStatus.COMPLETED);
    });

    it('rejects over-delivery receipt when quantity exceeds remaining PO quantity', async () => {
      const po = {
        id: 51,
        po_code: 'PO-51',
        status: POStatus.CONFIRMED,
        items: [{ id: 511, material_id: 10, product_id: null, quantity: 50 }],
      };
      mockPoRepo.findOne.mockResolvedValue(po);
      mockGrRepo.find.mockResolvedValueOnce([
        { status: GoodsReceiptStatus.COMPLETED, items: [{ po_item_id: 511, quantity: 30 }] },
      ]);

      await expect(
        service.createGoodsReceipt(51, {
          client_request_id: 'golive-createGoodsReceipt-2',
          code: 'PNK-OVER-51',
          date: '2026-12-08',
          shipping_fee: 15000,
          items: [{ po_item_id: 511, quantity: 21 }],
        }),
      ).rejects.toThrow(BadRequestException);

      expect(mockInventoryService.createDraftReceipt).not.toHaveBeenCalled();
      expect(mockInventoryService.confirmReceipt).not.toHaveBeenCalled();
    });

    it('accepts receiving exact remaining PO quantity after prior COMPLETED receipts', async () => {
      const po = {
        id: 53,
        po_code: 'PO-53',
        status: POStatus.PARTIAL_DELIVERED,
        items: [{ id: 531, material_id: 12, product_id: null, quantity: 50 }],
      };
      mockPoRepo.findOne
        .mockResolvedValueOnce(po)
        .mockResolvedValueOnce(po)
        .mockResolvedValueOnce({ ...po, status: POStatus.DELIVERED });
      mockGrRepo.find.mockResolvedValueOnce([
        { status: GoodsReceiptStatus.COMPLETED, items: [{ po_item_id: 531, quantity: 30 }] },
      ]);

      const result = await service.createGoodsReceipt(53, {
        client_request_id: 'golive-createGoodsReceipt-3',
        code: 'PNK-EXACT-53',
        items: [{ po_item_id: 531, quantity: 20 }],
      });

      expect(mockInventoryService.createDraftReceipt).toHaveBeenCalledWith(
        expect.objectContaining({
          items: [{ po_item_id: 531, material_id: 12, product_id: null, quantity: 20 }],
        }),
        expect.anything(),
      );
      expect(result.status).toBe(GoodsReceiptStatus.COMPLETED);
    });

    it('throws BadRequestException when all receipt items have 0/negative/NaN quantities or unknown po_item_id', async () => {
      mockPoRepo.findOne.mockResolvedValue({
        id: 52,
        po_code: 'PO-52',
        status: POStatus.ORDERED,
        items: [{ id: 521, material_id: 11, quantity: 20 }],
      });

      await expect(
        service.createGoodsReceipt(52, {
          client_request_id: 'golive-createGoodsReceipt-4',
          items: [
            { po_item_id: 521, quantity: 0 },
            { po_item_id: 521, quantity: -5 },
            { po_item_id: 521, quantity: 'abc' },
            { po_item_id: 9999, quantity: 10 },
          ],
        }),
      ).rejects.toThrow(BadRequestException);

      expect(mockInventoryService.createDraftReceipt).not.toHaveBeenCalled();
    });
  });

  describe('getByUuid & supplierAction', () => {
    it.each([
      { action: 'UPDATE_PROGRESS', items: [{ item_id: 701, completed_qty: 12 }] },
      { action: 'SUBMIT_QC', item_id: 701, inspected_quantity: 10, passed_quantity: 10 },
    ])('returns the first $action result for the same form', async body => {
      const item = { id: 701, quantity: 10, actual_quantity: 0, unit_price: 50 };
      const po = { id: 61, uuid: 'demo', po_code: 'PO-61', status: POStatus.ORDERED, items: [item] };
      mockPoRepo.findOne.mockResolvedValue(po);
      mockPoItemRepo.findBy.mockResolvedValue([item]);
      const action = parseSupplierAction({ ...body, client_request_id: '632c8853-33b6-43b2-975c-45fa7671a1d7' });
      const first = await service.supplierAction(po.uuid, action);
      po.po_code = 'PO-62';
      expect(await service.supplierAction(po.uuid, action)).toEqual(first);
      expect(mockPoRepo.update).toHaveBeenCalledTimes(1);
      if (body.action === 'SUBMIT_QC') expect(mockQcRepo.save).toHaveBeenCalledTimes(1);
      else expect(item.actual_quantity).toBe(12);
      await expect(service.supplierAction(po.uuid, { ...action, note: 'Demo' })).rejects.toMatchObject({ status: 409 });
      mockPoRepo.findOne.mockResolvedValue(null);
      await expect(service.supplierAction(po.uuid, action)).rejects.toThrow(NotFoundException);
    });

    it('limits material lookup to non-draft orders of the supplier', async () => {
      mockPoRepo.manager.findOne = async () => ({ id: 7, portal_issued_at: new Date() });
      await expect(service.getSupplierPortalOutsourcingMaterials('demo', 1)).rejects.toThrow(NotFoundException);
      expect(mockPoRepo.findOne).toHaveBeenCalledWith({
        where: { id: 1, supplier_id: 7, status: expect.objectContaining({ type: 'not', value: POStatus.DRAFT }) },
      });
    });
    it('throws NotFoundException in getByUuid and supplierAction when PO does not exist', async () => {
      mockPoRepo.findOne.mockResolvedValue(null);

      await expect(service.getByUuid('missing-uuid')).rejects.toThrow(NotFoundException);
      await expect(service.supplierAction('missing-uuid', { action: 'CONFIRM' })).rejects.toThrow(NotFoundException);
    });

    it('transitions SENT -> CONFIRMED on CONFIRM and rejects CONFIRM from ORDERED', async () => {
      const po = {
        id: 60,
        po_code: 'PO-60',
        pfo_id: 8,
        status: POStatus.SENT,
        items: [],
      };
      mockPoRepo.findOne.mockResolvedValue(po);

      const confirmed = await service.supplierAction('uuid-60', { action: 'CONFIRM', note: 'NCC nhận đơn' });
      expect(confirmed.status).toBe(POStatus.CONFIRMED);
      expect(mockPoRepo.update).toHaveBeenCalledWith(
        { id: 60, status: POStatus.SENT },
        expect.objectContaining({
          status: POStatus.CONFIRMED,
          outsourcing_delivery_info: expect.objectContaining({ confirmed_note: 'NCC nhận đơn' }),
        }),
      );
      expect(mockPlanningService.checkAndUpdatePfoStatus).toHaveBeenCalledWith(8);

      mockPoRepo.findOne.mockResolvedValueOnce({ id: 60, status: POStatus.ORDERED });
      await expect(service.supplierAction('uuid-60', { action: 'CONFIRM' })).rejects.toThrow(BadRequestException);
    });

    it.each(['CONFIRM', 'REJECT'] as const)('blocks %s on a DRAFT order without writing to the DB', async kind => {
      mockPoRepo.findOne.mockResolvedValue({ id: 64, po_code: 'PO-64', status: POStatus.DRAFT, items: [] });
      mockPoRepo.update.mockClear();
      mockPoItemRepo.save.mockClear();
      await expect(service.supplierAction('uuid-64', { action: kind, reason: 'Demo' })).rejects.toMatchObject({
        message: 'Đơn hàng chưa được gửi chính thức. Vui lòng liên hệ người phụ trách mua hàng.',
      });
      expect(mockPoRepo.update).not.toHaveBeenCalled();
      expect(mockPoItemRepo.save).not.toHaveBeenCalled();
    });

    it('still allows REJECT on a SENT order', async () => {
      mockPoRepo.findOne.mockResolvedValue({ id: 65, po_code: 'PO-65', status: POStatus.SENT, items: [] });
      const res = await service.supplierAction('uuid-65', { action: 'REJECT', reason: 'Demo' });
      expect(res.status).toBe(POStatus.CANCELLED);
    });

    it('updates item progress on UPDATE_PROGRESS, transitions CONFIRMED -> ORDERED, and rejects unknown item_id', async () => {
      const poItems = [{ id: 701, quantity: 100, actual_quantity: 20, unit_price: 5000 }];
      const po = {
        id: 61,
        po_code: 'PO-61',
        status: POStatus.CONFIRMED,
        items: poItems,
      };
      mockPoRepo.findOne.mockResolvedValue(po);
      mockPoItemRepo.findBy.mockResolvedValueOnce(poItems);

      const updated = await service.supplierAction('uuid-61', {
        action: 'UPDATE_PROGRESS',
        items: [{ item_id: 701, completed_qty: 30 }],
        note: 'Hoàn thành 50%',
      });

      expect(updated.status).toBe(POStatus.ORDERED);
      expect(updated.items[0].actual_quantity).toBe(50);
      expect(updated.items[0].actual_subtotal).toBe(250000);
      expect(mockPoItemRepo.save).toHaveBeenCalled();

      mockPoRepo.findOne.mockResolvedValueOnce({ id: 61, status: POStatus.ORDERED });
      mockPoItemRepo.findBy.mockResolvedValueOnce([{ id: 701, quantity: 100 }]);
      await expect(
        service.supplierAction('uuid-61', {
          action: 'UPDATE_PROGRESS',
          items: [{ item_id: 9999, completed_qty: 5 }],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('records MARK_COMPLETED delivery info without changing PO status to DELIVERED and rejects SENT/duplicate PO', async () => {
      const po = { id: 62, status: POStatus.ORDERED, items: [] };
      mockPoRepo.findOne.mockResolvedValue(po);
      const marked = await service.supplierAction('uuid-62', {
        action: 'MARK_COMPLETED',
        note: 'Đã giao đủ',
      });
      expect(marked.status).toBe(POStatus.ORDERED);
      expect(marked.outsourcing_delivery_info?.completed_at).toBeTruthy();

      mockPoRepo.findOne.mockResolvedValueOnce({
        id: 62,
        status: POStatus.ORDERED,
        outsourcing_delivery_info: { completed_at: '2026-12-15T00:00:00.000Z' },
      });
      await expect(service.supplierAction('uuid-62', { action: 'MARK_COMPLETED' })).rejects.toThrow(
        BadRequestException,
      );

      mockPoRepo.findOne.mockResolvedValueOnce({ id: 62, status: POStatus.SENT });
      await expect(service.supplierAction('uuid-62', { action: 'MARK_COMPLETED' })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('creates QualityInspection on SUBMIT_QC and rejects DRAFT/CANCELLED or unknown item_id', async () => {
      mockPoRepo.findOne.mockResolvedValue({
        id: 63,
        po_code: 'PO-63',
        supplier_id: 4,
        pfo_id: 9,
        status: POStatus.ORDERED,
        supplier: { name: 'Nhà gia công Test 01' },
        items: [],
      });
      mockPoItemRepo.findBy.mockResolvedValueOnce([{ id: 801, quantity: 100 }]);

      await service.supplierAction('uuid-63', {
        action: 'SUBMIT_QC',
        item_id: 801,
        inspected_quantity: 100,
        passed_quantity: 98,
        defect_quantity: 2,
        note: 'Kiểm tra lô 1',
      });

      expect(mockQcRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          po_id: 63,
          type: 'OUTSOURCING',
          status: 'PENDING',
          total_quantity: 100,
          passed_quantity: 98,
          defect_quantity: 2,
          inspector: 'Nhà gia công Test 01',
        }),
      );

      mockPoRepo.findOne.mockResolvedValueOnce({ id: 63, status: POStatus.DRAFT });
      await expect(
        service.supplierAction('uuid-63', {
          action: 'SUBMIT_QC',
          inspected_quantity: 10,
          passed_quantity: 10,
          defect_quantity: 0,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('uses delivered quantities for the selected line and preserves 30 supplier defects through completion', async () => {
      mockPoRepo.findOne.mockResolvedValue({
        id: 63, status: POStatus.ORDERED, supplier_id: 4,
      });
      mockPoItemRepo.findBy.mockResolvedValue([
        { id: 801, quantity: 200, product_id: 10 },
        { id: 802, quantity: 100, product_id: 11 },
      ]);
      mockGrRepo.find.mockResolvedValue([{ items: [
        { po_item_id: 801, quantity: '80.00' },
        { po_item_id: null, product_id: 10, quantity: '20.00' },
        { po_item_id: 802, quantity: '40.00' },
      ] }]);
      const action = { action: 'SUBMIT_QC' as const, item_id: 801, inspected_quantity: 100, passed_quantity: 70, defect_quantity: 30 };
      await expect(service.supplierAction('uuid-63', {
        ...action, inspected_quantity: 101,
      })).rejects.toThrow(BadRequestException);
      await service.supplierAction('uuid-63', action);

      expect(mockGrRepo.find).toHaveBeenCalledWith(expect.objectContaining({
        where: { po_id: 63, status: GoodsReceiptStatus.COMPLETED },
      }));
      let inspection = await mockQcRepo.save.mock.results[0].value;
      expect(inspection).toMatchObject({
        code: expect.stringMatching(/^QC-SUP-\d{6}-001$/),
        total_quantity: 100,
        defect_quantity: 30,
      });
      mockQcRepo.findOne.mockImplementation(async () => ({ ...inspection }));
      const qcService = new QCService(mockQcRepo);
      inspection = await qcService.startInspection(inspection.id);
      await expect(qcService.completeInspection(inspection.id, {})).resolves.toMatchObject({
        status: QCStatus.FAILED, passed_quantity: 70, defect_quantity: 30, defect_rate: 30, defect_items: [],
      });
    });

    it('throws BadRequestException if concurrent status change causes CAS update affected !== 1', async () => {
      mockPoRepo.findOne.mockResolvedValueOnce({ id: 64, status: POStatus.SENT });
      mockPoRepo.update.mockResolvedValueOnce({ affected: 0 });

      await expect(service.supplierAction('uuid-64', { action: 'CONFIRM' })).rejects.toThrow(BadRequestException);
    });

    it('32-02: createGoodsReceipt allows replacement up to returned qty and blocks exceeding net remaining', async () => {
      const po = {
        id: 65,
        po_code: 'PO-65',
        status: POStatus.PARTIAL_DELIVERED,
        parent_po_id: null,
        items: [{ id: 651, material_id: 11, product_id: null, quantity: 10 }],
      };
      mockPoRepo.findOne.mockResolvedValue(po);
      mockGrRepo.find.mockResolvedValue([
        { id: 700, po_id: 65, status: GoodsReceiptStatus.COMPLETED, items: [{ po_item_id: 651, material_id: 11, quantity: 10 }] },
      ]);
      mockInventoryService.loadConfirmedReturnedPoItems = jest.fn().mockResolvedValue([
        { po_item_id: 651, material_id: 11, quantity: 4, purchase_return: { return_type: 'VENDOR_RETURN', status: 'STOCK_CONFIRMED' } },
      ]);

      await service.createGoodsReceipt(65, {
        client_request_id: 'recv-repl-4',
        items: [{ po_item_id: 651, material_id: 11, quantity: 4 }],
      });
      expect(mockInventoryService.createDraftReceipt).toHaveBeenCalledWith(
        expect.objectContaining({
          po_id: 65,
          items: [expect.objectContaining({ po_item_id: 651, quantity: 4 })],
        }),
        expect.anything(),
      );

      await expect(
        service.createGoodsReceipt(65, {
          client_request_id: 'recv-repl-5',
          items: [{ po_item_id: 651, material_id: 11, quantity: 5 }],
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
