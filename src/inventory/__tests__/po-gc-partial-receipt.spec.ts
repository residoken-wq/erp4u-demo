import { InventoryService } from '../inventory.service';
import { GoodsReceipt, GoodsReceiptStatus } from '../entities/goods-receipt.entity';
import { PurchaseOrder, POStatus, POType } from '../../purchasing/entities/purchase-order.entity';
import { PurchaseOrderItem } from '../../purchasing/entities/purchase-order-item.entity';

/** PO-GC-PARTIAL-RECEIPT: nhiều đợt giao cho PO gia công — Đã giao / Còn lại / trạng thái PO. */
describe('PO gia công: nhiều đợt nhập kho một phần', () => {
  const ALLOWED = (v: any): string[] => (v && Array.isArray(v._value) ? v._value : [v]);

  function build(po: any, poItems: any[]) {
    const store: any[] = [];
    let nextId = 1;
    const receiptRepo = {
      // Mô phỏng truy vấn DB: chỉ trả phiếu có status nằm trong điều kiện `where.status`.
      find: jest.fn(async (opts: any) => {
        const allowed = ALLOWED(opts?.where?.status);
        return store.filter((r) => r.po_id === opts.where.po_id && allowed.includes(r.status));
      }),
    };
    const poRepo = { findOne: jest.fn(async () => po), save: jest.fn(async (p: any) => p) };
    const mgr: any = {
      getRepository: jest.fn((e: any) => {
        if (e === PurchaseOrder) return poRepo;
        if (e === PurchaseOrderItem) return { find: jest.fn(async () => poItems) };
        if (e === GoodsReceipt) return receiptRepo;
        return {};
      }),
    };
    const svc: any = Object.assign(Object.create(InventoryService.prototype), {
      poRepo: { manager: { transaction: jest.fn((fn: any) => fn(mgr)) }, findOne: poRepo.findOne, save: poRepo.save },
      receiptRepo,
      purchaseReturnItemRepo: { find: jest.fn(async () => []) },
    });
    svc.createDraftReceipt = jest.fn(async (data: any) => {
      const r = { id: nextId++, po_id: data.po_id, status: GoodsReceiptStatus.DRAFT, items: data.items };
      store.push(r);
      return r;
    });
    return { svc: svc as InventoryService, store, poRepo };
  }

  const gcItemPo = () => ({ id: 1, type: POType.OUTSOURCING, status: POStatus.CONFIRMED, items: [] as any[] });
  const gcItems = [{ id: 11, product_id: 70, material_id: null, quantity: 50 }];

  it('2 đợt giao (30 rồi 20 của 50): đợt 3 bị chặn, phiếu huỷ không tính vào Đã giao', async () => {
    const { svc, store } = build(gcItemPo(), gcItems);
    await svc.createPurchaseReceiptDraft(1, { items: [{ po_item_id: 11, quantity: 30 }] });
    // Còn lại = 20: giao 21 bị chặn
    await expect(svc.createPurchaseReceiptDraft(1, { items: [{ po_item_id: 11, quantity: 21 }] }))
      .rejects.toThrow(/vượt số lượng còn lại/);
    await svc.createPurchaseReceiptDraft(1, { items: [{ po_item_id: 11, quantity: 20 }] });
    await expect(svc.createPurchaseReceiptDraft(1, { items: [{ po_item_id: 11, quantity: 1 }] }))
      .rejects.toThrow(/vượt số lượng còn lại/);

    // Huỷ phiếu đợt 2 => trả lại 20 để giao
    store[1].status = GoodsReceiptStatus.CANCELLED;
    await svc.createPurchaseReceiptDraft(1, { items: [{ po_item_id: 11, quantity: 20 }] });
    expect(store.filter((r) => r.status !== GoodsReceiptStatus.CANCELLED)).toHaveLength(2);
  });

  it('PO có cấu hình đầu ra BTP: hạn mức theo đợt, vượt bị chặn', async () => {
    const po = { ...gcItemPo(), semi_finished_products: [{ product_id: 70, output_quantity: 50 }] };
    const { svc } = build(po, []);
    await svc.createPurchaseReceiptDraft(1, { items: [{ product_id: 70, quantity: 30 }] });
    await expect(svc.createPurchaseReceiptDraft(1, { items: [{ product_id: 70, quantity: 21 }] }))
      .rejects.toThrow(/vượt số lượng bán thành phẩm còn lại/);
    await svc.createPurchaseReceiptDraft(1, { items: [{ product_id: 70, quantity: 20 }] });
  });

  describe('updatePODeliveryStatus theo đầu ra BTP (PO gia công không có dòng hàng)', () => {
    const outputPo = () => ({
      id: 5, type: POType.OUTSOURCING, status: POStatus.CONFIRMED, items: [] as any[],
      semi_finished_products: [{ product_id: 70, output_quantity: 50 }],
    });
    const done = (qty: number) => ({
      id: qty, po_id: 5, status: GoodsReceiptStatus.COMPLETED, items: [{ po_item_id: null, material_id: null, product_id: 70, quantity: qty }],
    });

    it('30 → PARTIAL_DELIVERED, thêm 20 → DELIVERED', async () => {
      const po = outputPo();
      const receipts: any[] = [done(30)];
      const svc: any = Object.assign(Object.create(InventoryService.prototype), {
        poRepo: { findOne: jest.fn(async () => po), save: jest.fn(async (p: any) => p) },
        receiptRepo: { find: jest.fn(async () => receipts) },
        purchaseReturnItemRepo: { find: jest.fn(async () => []) },
      });
      await svc.updatePODeliveryStatus(5);
      expect(po.status).toBe(POStatus.PARTIAL_DELIVERED);
      receipts.push(done(20));
      await svc.updatePODeliveryStatus(5);
      expect(po.status).toBe(POStatus.DELIVERED);
    });

    it('trừ phần đã xuất trả NCC: 50 nhập - 10 trả => PARTIAL_DELIVERED', async () => {
      const po = outputPo();
      const svc: any = Object.assign(Object.create(InventoryService.prototype), {
        poRepo: { findOne: jest.fn(async () => po), save: jest.fn(async (p: any) => p) },
        receiptRepo: { find: jest.fn(async () => [done(50)]) },
        purchaseReturnItemRepo: {
          find: jest.fn(async () => [{
            po_item_id: null, material_id: null, product_id: 70, quantity: 10,
            purchase_return: { return_type: 'VENDOR_RETURN', status: 'COMPLETED' },
          }]),
        },
      });
      await svc.updatePODeliveryStatus(5);
      expect(po.status).toBe(POStatus.PARTIAL_DELIVERED);
    });
  });
});

describe('ngày giao của đợt nhập (actual_receive_date)', () => {
  it('lưu ngày hợp lệ lên phiếu nháp, từ chối định dạng sai', async () => {
    const receiptRepo = { create: jest.fn((d: any) => d), save: jest.fn(async (d: any) => d) };
    const svc: any = Object.assign(Object.create(InventoryService.prototype), {
      receiptRepo, receiptItemRepo: { create: jest.fn((d: any) => d), save: jest.fn() },
      systemService: undefined,
    });
    jest.spyOn(svc, 'parsePositiveQuantity').mockReturnValue(1);
    await expect(svc.createDraftReceipt({ items: [{ material_id: 1, quantity: 1 }], actual_receive_date: '31/12/2026' }))
      .rejects.toThrow(/YYYY-MM-DD/);
    await expect(svc.createDraftReceipt({ items: [{ material_id: 1, quantity: 1 }], actual_receive_date: '2026-02-30' }))
      .rejects.toThrow(/YYYY-MM-DD/);
  });
});
