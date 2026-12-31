jest.mock('sanitize-html', () => jest.fn((html: string) => html));

import { PurchasingService } from '../purchasing.service';
import { PurchaseOrder, POStatus, POType } from '../entities/purchase-order.entity';
import { PurchaseOrderItem } from '../entities/purchase-order-item.entity';
import { GoodsReceiptStatus } from '../../inventory/entities/goods-receipt.entity';
import {
  calculatePurchaseLineSubtotal,
  calculatePurchaseOrderTotals,
} from '../purchase-vat-basis.util';

describe('PO Total Calculation (INV-PO-TOTAL)', () => {
  describe('Shared formula: calculatePurchaseLineSubtotal & calculatePurchaseOrderTotals', () => {
    it('sums multiple lines with VAT = 0%', () => {
      const items = [
        { quantity: 30, unit_price: 24000, raw_quantity: 30, wastage_rate: 0 },
        { quantity: 28, unit_price: 30000, raw_quantity: 28, wastage_rate: 0 },
        { quantity: 30, unit_price: 30000, raw_quantity: 30, wastage_rate: 0 },
      ];
      expect(calculatePurchaseLineSubtotal(items[0].quantity, items[0].unit_price)).toBe(720000);
      expect(
        calculatePurchaseOrderTotals({ items, vatRate: 0, vatBasis: 'POST_VAT' }),
      ).toEqual({
        preVatAmount: 2460000,
        vatAmount: 0,
        shippingFee: 0,
        totalAmount: 2460000,
      });
    });

    it('calculates VAT > 0 under POST_VAT and excludes VAT under PRE_VAT', () => {
      const items = [
        { quantity: 10, unit_price: 120000 },
        { quantity: 5, unit_price: 80000 },
      ];
      expect(
        calculatePurchaseOrderTotals({ items, vatRate: 8, vatBasis: 'POST_VAT' }),
      ).toEqual({
        preVatAmount: 1600000,
        vatAmount: 128000,
        shippingFee: 0,
        totalAmount: 1728000,
      });
      expect(
        calculatePurchaseOrderTotals({ items, vatRate: 8, vatBasis: 'PRE_VAT' }),
      ).toEqual({
        preVatAmount: 1600000,
        vatAmount: 0,
        shippingFee: 0,
        totalAmount: 1600000,
      });
    });

    it('uses quantity * unit_price for lines with wastage_rate > 0 (without double-applying wastage or using raw_quantity)', () => {
      // raw_quantity = 100, wastage_rate = 10% => quantity = 110 (đã gồm hao hụt), đơn giá = 15,000
      const items = [
        { quantity: 110, raw_quantity: 100, wastage_rate: 10, total_quantity: 110, unit_price: 15000 },
        { quantity: 52.5, raw_quantity: 50, wastage_rate: 5, total_quantity: 52.5, unit_price: 20000 },
      ];
      expect(
        calculatePurchaseOrderTotals({
          items,
          vatRate: 10,
          vatBasis: 'POST_VAT',
        }),
      ).toEqual({
        preVatAmount: 2700000,
        vatAmount: 270000,
        shippingFee: 0,
        totalAmount: 2970000,
      });
    });
  });

  describe('PurchasingService integration with shared formula', () => {
    let service: PurchasingService;
    let mockPoRepo: any;
    let mockPoItemRepo: any;
    let mockGrRepo: any;
    let mockPurchaseReturnsService: any;

    beforeEach(() => {
      mockPoItemRepo = {
        save: jest.fn(async (items) => items),
      };
      mockGrRepo = {
        find: jest.fn().mockResolvedValue([]),
        update: jest.fn(),
      };
      mockPurchaseReturnsService = {
        getPurchaseReversalBalance: jest.fn().mockResolvedValue({
          received_payable_amount: 0,
          returned_payable_amount: 0,
          debt_allocated_payable_amount: 0,
          pooled_receipt_shipping_amount: 0,
        }),
      };

      const manager: any = {
        getRepository: jest.fn((entity: any) => {
          if (entity === PurchaseOrder) return mockPoRepo;
          if (entity === PurchaseOrderItem) return mockPoItemRepo;
          return mockGrRepo;
        }),
      };

      mockPoRepo = {
        create: jest.fn((d) => ({ ...d })),
        save: jest.fn(async (po) => ({ id: po.id ?? 1, ...po })),
        findOne: jest.fn().mockResolvedValue(null),
        manager: {
          ...manager,
          transaction: jest.fn(async (cb: any) => cb(manager)),
        },
      };

      service = new PurchasingService(
        mockPoRepo,
        mockPoItemRepo,
        mockGrRepo,
        {} as any,
        { findOneBySku: jest.fn().mockResolvedValue(null) } as any,
        {} as any,
        { syncPoPrices: jest.fn(), checkAndUpdatePfoStatus: jest.fn() } as any,
        { find: jest.fn().mockResolvedValue([]), findOne: jest.fn() } as any,
        { getValue: jest.fn().mockResolvedValue('POST_VAT') } as any,
        mockPurchaseReturnsService,
      );
    });

    it('keeps staff notes per line on create, edit, omission and clearing', async () => {
      const po = await service.createPO({
        po_code: 'PO-DEMO', items: [{ quantity: 1, unit_price: 10, staff_note: '  Demo  ' }],
      });
      expect(po.items[0].staff_note).toBe('Demo');
      po.items[0].id = 1;
      po.items[0].internal_note = 'Workshop';
      mockPoRepo.findOne.mockResolvedValue(po);
      const update = (fields: object) => service.updatePO(po.id, { items: [{ id: 1, ...fields }] });
      await update({ staff_note: '  Updated  ' });
      expect(mockPoItemRepo.save).toHaveBeenCalledWith([expect.objectContaining({
        staff_note: 'Updated', internal_note: 'Workshop',
      })]);
      expect((await update({ quantity: 2 })).items[0].staff_note).toBe('Updated');
      expect((await update({ staff_note: '   ' })).items[0].staff_note).toBeNull();
    });

    it('validates the trimmed staff note on create and update', async () => {
      const line = { quantity: 1, unit_price: 10, staff_note: 'x'.repeat(1001) };
      await expect(service.createPO({ po_code: 'PO-DEMO', items: [line] })).rejects.toMatchObject({ status: 400 });
      mockPoRepo.findOne.mockResolvedValue({ id: 1, items: [{ id: 2 }] });
      await expect(service.updatePO(1, { items: [{ id: 2, ...line }] })).rejects.toMatchObject({ status: 400 });
      expect(mockPoItemRepo.save).not.toHaveBeenCalled();
      const po = await service.createPO({ po_code: 'PO-DEMO', items: [{ ...line, staff_note: ' ' + 'x'.repeat(1000) }] });
      expect(po.items[0].staff_note).toHaveLength(1000);
    });

    it('createPO computes line subtotals and total_amount consistently for multi-line + VAT', async () => {
      const po = await service.createPO({
        po_code: 'PO-MULTI-01',
        supplier_id: 1,
        vat_rate: 8,
        items: [
          { description: 'SP A', quantity: 30, unit_price: 24000 },
          { description: 'SP B', quantity: 28, unit_price: 30000 },
          { description: 'SP C', quantity: 30, unit_price: 30000 },
        ],
      });

      expect(po.items.map((i) => i.subtotal)).toEqual([720000, 840000, 900000]);
      expect(po.total_amount).toBe(2656800);
    });

    it('getPODetail returns breakdown without adding PNK shipping_fee into PO total/payable', async () => {
      mockPoRepo.findOne.mockResolvedValue({
        id: 101,
        po_code: 'PO-GC-PFO1-V1-7084693',
        type: POType.OUTSOURCING,
        status: POStatus.DELIVERED,
        vat_rate: 0,
        vat_basis: 'POST_VAT',
        total_amount: 2460000,
        paid_amount: 0,
        items: [
          { id: 1, quantity: 30, unit_price: 24000, subtotal: 720000 },
          { id: 2, quantity: 28, unit_price: 30000, subtotal: 840000 },
          { id: 3, quantity: 30, unit_price: 30000, subtotal: 900000 },
        ],
      });
      mockGrRepo.find.mockResolvedValue([
        { id: 11, po_id: 101, status: GoodsReceiptStatus.COMPLETED, shipping_fee: 175000 },
      ]);
      mockPurchaseReturnsService.getPurchaseReversalBalance.mockResolvedValue({
        received_payable_amount: 2460000,
        returned_payable_amount: 0,
        debt_allocated_payable_amount: 0,
        pooled_receipt_shipping_amount: 0,
      });

      const detail = await service.getPODetail(101);

      expect(detail).toMatchObject({
        items_subtotal: 2460000,
        vat_amount: 0,
        receipt_shipping_fee: 175000,
        total_amount: 2460000,
        remaining_amount: 2460000,
      });
    });

    it('updatePO recalculates stale total_amount and stale item subtotal without adding PNK shipping_fee', async () => {
      const existingPo: any = {
        id: 102,
        po_code: 'PO-GC-STALE',
        type: POType.OUTSOURCING,
        status: POStatus.DELIVERED,
        vat_rate: 0,
        vat_basis: 'POST_VAT',
        total_amount: 2635000,
        items: [
          { id: 1, quantity: 30, unit_price: 24000, subtotal: 999999 },
          { id: 2, quantity: 28, unit_price: 30000, subtotal: 840000 },
          { id: 3, quantity: 30, unit_price: 30000, subtotal: 900000 },
        ],
      };
      mockPoRepo.findOne.mockResolvedValue(existingPo);
      mockGrRepo.find.mockResolvedValue([
        { id: 12, po_id: 102, status: GoodsReceiptStatus.COMPLETED, shipping_fee: 175000 },
      ]);

      const saved = await service.updatePO(102, { note: 'Lưu thay đổi kiểm tra tổng' });

      expect(saved.total_amount).toBe(2460000);

      const savedWithVat = await service.updatePO(102, {
        vat_rate: 10,
        items: [
          { id: 1, quantity: 30, unit_price: 24000 },
          { id: 2, quantity: 28, unit_price: 30000 },
          { id: 3, quantity: 30, unit_price: 30000 },
        ],
      });
      expect(savedWithVat.items[0].subtotal).toBe(720000);
      expect(savedWithVat.total_amount).toBe(2706000);
    });
  });
});
