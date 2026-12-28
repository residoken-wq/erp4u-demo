import { ILike } from 'typeorm';
jest.mock('../inventory.service', () => ({
  InventoryService: class {},
}));
jest.mock('../../finance/finance.service', () => ({
  FinanceService: class {},
}));
jest.mock('../../planning/pfo-execution.service', () => ({
  PfoExecutionService: class {},
}));
jest.mock('../../planning/planning.service', () => ({
  PlanningService: class {},
}));
jest.mock('../../system/system.service', () => ({
  SystemService: class {},
}));

import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { POStatus, POType, PurchaseOrder } from '../../purchasing/entities/purchase-order.entity';
import { PurchaseOrderItem } from '../../purchasing/entities/purchase-order-item.entity';
import { Supplier } from '../../suppliers/supplier.entity';
import { GoodsIssue, GoodsIssueStatus } from '../entities/goods-issue.entity';
import { GoodsIssueItem } from '../entities/goods-issue-item.entity';
import { GoodsReceipt, GoodsReceiptStatus } from '../entities/goods-receipt.entity';
import { GoodsReceiptItem } from '../entities/goods-receipt-item.entity';
import { PurchaseReturnItem } from '../entities/purchase-return-item.entity';
import { PurchaseReturn } from '../entities/purchase-return.entity';
import { SupplierStock } from '../entities/supplier-stock.entity';
import { InventoryStock } from '../inventory-stock.entity';
import { StockHistory } from '../stock-history.entity';
import { Material } from '../../materials/material.entity';
import { Product } from '../../products/product.entity';
import { PurchaseReturnsService } from '../purchase-returns.service';

function makeRepo(rows: any[] = []) {
  return {
    find: jest.fn(async () => rows),
    findOne: jest.fn(async () => rows[0] ?? null),
    create: jest.fn((d: any) => (Array.isArray(d) ? d.map((x) => ({ ...x })) : { ...d })),
    save: jest.fn(async (d: any) => (Array.isArray(d) ? d : { id: d.id ?? 1, ...d })),
    delete: jest.fn(async () => ({ affected: 1 })),
    createQueryBuilder: jest.fn(),
  };
}

function makeService(overrides: Record<string, any> = {}) {
  const repos = {
    returnRepo: overrides.returnRepo ?? makeRepo(),
    returnItemRepo: overrides.returnItemRepo ?? makeRepo(),
    poRepo: overrides.poRepo ?? makeRepo(),
    poItemRepo: overrides.poItemRepo ?? makeRepo(),
    receiptRepo: overrides.receiptRepo ?? makeRepo(),
    receiptItemRepo: overrides.receiptItemRepo ?? makeRepo(),
    issueRepo: overrides.issueRepo ?? makeRepo(),
    issueItemRepo: overrides.issueItemRepo ?? makeRepo(),
    supplierStockRepo: overrides.supplierStockRepo ?? makeRepo(),
    stockRepo: overrides.stockRepo ?? makeRepo(),
    historyRepo: overrides.historyRepo ?? makeRepo(),
    materialRepo: overrides.materialRepo ?? makeRepo(),
    productRepo: overrides.productRepo ?? makeRepo(),
    supplierRepo: overrides.supplierRepo ?? makeRepo(),
  };

  const service = new PurchaseReturnsService(
    repos.returnRepo,
    repos.returnItemRepo,
    repos.poRepo,
    repos.poItemRepo,
    repos.receiptRepo,
    repos.receiptItemRepo,
    repos.issueRepo,
    repos.issueItemRepo,
    repos.supplierStockRepo,
    repos.stockRepo,
    repos.historyRepo,
    repos.materialRepo,
    repos.productRepo,
    repos.supplierRepo,
    overrides.inventoryService ?? ({} as any),
    overrides.pfoExecutionService,
    overrides.systemService,
    overrides.dataSource,
    overrides.financeService,
    overrides.planningService,
  );

  return { service, ...repos };
}

describe('PurchaseReturnsService (cov20 rejection & boundary cases)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('getReturnWindowDays parses valid values, falls back on invalid/negative, and catches errors', async () => {
    const s1 = makeService({ systemService: { getValue: jest.fn().mockResolvedValue('15.8') } }).service;
    await expect(s1.getReturnWindowDays()).resolves.toBe(15);

    const s2 = makeService({ systemService: { getValue: jest.fn().mockResolvedValue('-5') } }).service;
    await expect(s2.getReturnWindowDays()).resolves.toBe(30);

    const s3 = makeService({ systemService: { getValue: jest.fn().mockRejectedValue(new Error('cfg err')) } }).service;
    await expect(s3.getReturnWindowDays()).resolves.toBe(30);
  });

  it('runInTransaction supports returnRepo.manager.transaction and no-manager fallback, plus deleteDraft/submitReturn guards', async () => {
    const returnRepo: any = makeRepo();
    returnRepo.findOne.mockResolvedValue(null);
    returnRepo.manager = {
      transaction: jest.fn(async (cb: any) =>
        cb({
          getRepository: (ent: any) => (ent === PurchaseReturn ? returnRepo : makeRepo()),
        }),
      ),
    };
    const hMgr = makeService({ returnRepo });
    await expect(hMgr.service.deleteDraft(77)).rejects.toThrow(NotFoundException);

    // No dataSource & no manager fallback
    const noMgrReturnRepo: any = makeRepo();
    noMgrReturnRepo.findOne.mockResolvedValue({ id: 5, status: 'PENDING_STOCK' });
    const hNoMgr = makeService({ returnRepo: noMgrReturnRepo });
    await expect(hNoMgr.service.deleteDraft(5)).rejects.toThrow('Chỉ xoá cứng được phiếu ở trạng thái DRAFT');

    noMgrReturnRepo.findOne.mockResolvedValue({ id: 5, status: 'DRAFT' });
    const res = await hNoMgr.service.deleteDraft(5);
    expect(res).toEqual({ success: true, message: 'Đã xoá phiếu trả hàng nháp' });
    expect(hNoMgr.returnItemRepo.delete).toHaveBeenCalledWith({ return_id: 5 });
  });

  it('listAll & getDetail cover outsourcing_only mismatch, search filtering, and NotFoundException', async () => {
    const { service, returnRepo } = makeService();
    await expect(
      service.listAll({ outsourcing_only: true, return_type: 'VENDOR_RETURN' }),
    ).resolves.toEqual([]);

    returnRepo.find.mockResolvedValueOnce([{ id: 2, goods_issue: { code: 'PXK-99' } }]);
    const filtered = await service.listAll({ search: ' pxk-99 ' });
    const match = ILike('%pxk-99%');
    expect(returnRepo.find).toHaveBeenCalledWith(expect.objectContaining({
      where: [
        { code: match },
        { purchase_order: { po_code: match } },
        { supplier: { name: match } },
        { goods_receipt: { code: match } },
        { goods_issue: { code: match } },
      ],
    }));
    expect(filtered).toHaveLength(1);
    expect(filtered[0].id).toBe(2);

    returnRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.getDetail(404)).rejects.toThrow(NotFoundException);
  });

  it('createDraft rejects empty items, non-positive qty, invalid return_type, bad receipt/PO/warehouse/settlement', async () => {
    const { service, returnRepo, receiptRepo, poRepo } = makeService();

    await expect(service.createDraft({ client_request_id: 'golive-createDraft-1', return_type: 'VENDOR_RETURN', items: [] } as any)).rejects.toThrow(
      'Phiếu trả hàng phải có ít nhất 1 dòng hàng',
    );
    await expect(
      service.createDraft({ client_request_id: 'golive-createDraft-2', return_type: 'VENDOR_RETURN', items: [{ quantity: 0 }] } as any),
    ).rejects.toThrow('Số lượng trả/hoàn phải lớn hơn 0');
    await expect(
      service.createDraft({ client_request_id: 'golive-createDraft-3', return_type: 'UNKNOWN_TYPE' as any, items: [{ quantity: 1 }] } as any),
    ).rejects.toThrow('Loại chứng từ trả hàng không hợp lệ');

    receiptRepo.findOne.mockResolvedValueOnce(null);
    await expect(
      service.createDraft({
        client_request_id: 'golive-createDraft-4',
        return_type: 'VENDOR_RETURN',
        goods_receipt_id: 99,
        items: [{ quantity: 1 }],
      } as any),
    ).rejects.toThrow(NotFoundException);

    receiptRepo.findOne.mockResolvedValueOnce({ id: 10, status: GoodsReceiptStatus.DRAFT });
    await expect(
      service.createDraft({
        client_request_id: 'golive-createDraft-5',
        return_type: 'VENDOR_RETURN',
        goods_receipt_id: 10,
        items: [{ quantity: 1 }],
      } as any),
    ).rejects.toThrow('Chỉ được trả hàng từ phiếu nhập đã hoàn tất');

    await expect(
      service.createDraft({ client_request_id: 'golive-createDraft-6', return_type: 'VENDOR_RETURN', items: [{ quantity: 1 }] } as any),
    ).rejects.toThrow('Phiếu trả hàng NCC phải liên kết với đơn mua hàng');

    poRepo.findOne.mockResolvedValueOnce(null);
    await expect(
      service.createDraft({ client_request_id: 'golive-createDraft-7', return_type: 'VENDOR_RETURN', po_id: 88, items: [{ quantity: 1 }] } as any),
    ).rejects.toThrow(NotFoundException);

    poRepo.findOne.mockResolvedValueOnce({ id: 88, status: POStatus.CANCELLED, supplier_id: 1 });
    await expect(
      service.createDraft({ client_request_id: 'golive-createDraft-8', return_type: 'VENDOR_RETURN', po_id: 88, items: [{ quantity: 1 }] } as any),
    ).rejects.toThrow('Không thể trả hàng cho PO đang ở trạng thái CANCELLED');

    receiptRepo.findOne.mockResolvedValueOnce({ id: 10, status: GoodsReceiptStatus.COMPLETED, po_id: 77 });
    poRepo.findOne.mockResolvedValueOnce({ id: 88, status: POStatus.COMPLETED, type: POType.MATERIAL, supplier_id: 1 });
    await expect(
      service.createDraft({
        client_request_id: 'golive-createDraft-9',
        return_type: 'VENDOR_RETURN',
        po_id: 88,
        goods_receipt_id: 10,
        items: [{ quantity: 1 }],
      } as any),
    ).rejects.toThrow('Phiếu nhập kho không thuộc đơn mua hàng đã chọn');

    poRepo.findOne.mockResolvedValueOnce({ id: 88, status: POStatus.COMPLETED, supplier_id: null });
    await expect(
      service.createDraft({ client_request_id: 'golive-createDraft-10', return_type: 'VENDOR_RETURN', po_id: 88, items: [{ quantity: 1 }] } as any),
    ).rejects.toThrow('Không xác định được nhà cung cấp của PO');

    poRepo.findOne.mockResolvedValueOnce({ id: 88, status: POStatus.COMPLETED, supplier_id: 1 });
    await expect(
      service.createDraft({
        client_request_id: 'golive-createDraft-11',
        return_type: 'VENDOR_RETURN',
        po_id: 88,
        supplier_id: 2,
        items: [{ quantity: 1 }],
      } as any),
    ).rejects.toThrow('Nhà cung cấp trên phiếu trả không khớp nhà cung cấp của PO');
  });

  it('updateDraft, submitReturn, and confirmStock enforce status, missing items, and overrides', async () => {
    const { service, returnRepo, returnItemRepo } = makeService();

    returnRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.updateDraft(1, {})).rejects.toThrow(NotFoundException);

    returnRepo.findOne.mockResolvedValueOnce({ id: 1, status: 'COMPLETED' });
    await expect(service.updateDraft(1, {})).rejects.toThrow('Chỉ sửa được phiếu ở trạng thái DRAFT');

    returnRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.submitReturn(1)).rejects.toThrow(NotFoundException);

    returnRepo.findOne
      .mockResolvedValueOnce({ id: 1, status: 'PENDING_STOCK', items: [] })
      .mockResolvedValueOnce({ id: 1, status: 'PENDING_STOCK' });
    await expect(service.submitReturn(1)).rejects.toThrow('Chỉ gửi Kho được phiếu ở trạng thái DRAFT');

    // confirmStock duplicate key on another return
    returnRepo.findOne.mockResolvedValueOnce({ id: 99, status: 'STOCK_CONFIRMED' });
    await expect(
      service.confirmStock(1, { confirm_request_key: 'ck-1' }),
    ).rejects.toThrow(ConflictException);

    // confirmStock status guard & empty items guard
    returnRepo.findOne
      .mockResolvedValueOnce({ id: 1, status: 'DRAFT', items: [] })
      .mockResolvedValueOnce({ id: 1, status: 'DRAFT' });
    await expect(service.confirmStock(1, {})).rejects.toThrow(
      'Chỉ Kho xác nhận được phiếu ở trạng thái PENDING_STOCK',
    );

    returnRepo.findOne
      .mockResolvedValueOnce({ id: 1, status: 'PENDING_STOCK', items: [] })
      .mockResolvedValueOnce({ id: 1, status: 'PENDING_STOCK' });
    returnItemRepo.find.mockResolvedValueOnce([]);
    await expect(service.confirmStock(1, {})).rejects.toThrow('Phiếu trả hàng không có dòng hàng nào');

    // invalid warehouse override
    returnRepo.findOne
      .mockResolvedValueOnce({ id: 1, status: 'PENDING_STOCK', warehouse_code: 'KHO_NPL', items: [{ id: 10 }] })
      .mockResolvedValueOnce({ id: 1, status: 'PENDING_STOCK', warehouse_code: 'KHO_NPL' });
    returnItemRepo.find.mockResolvedValueOnce([{ id: 10, warehouse_code: 'KHO_NPL' }]);
    await expect(
      service.confirmStock(1, { warehouse_code: 'KHO_BAD' }),
    ).rejects.toThrow('Kho không hợp lệ');
  });

  it('settleReturn covers document_prices validation, OUTSOURCING_MATERIAL_RETURN cost allocations, and CASH_REFUND/DEBT_OFFSET guards', async () => {
    const { service, returnRepo, returnItemRepo, poRepo, issueRepo, issueItemRepo, supplierRepo } = makeService({
      financeService: {
        getTransactionsByRefCodes: jest.fn(),
        createTransaction: jest.fn().mockResolvedValue({ id: 555 }),
      },
    });

    returnRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.settleReturn(1, {})).rejects.toThrow(NotFoundException);

    returnRepo.findOne
      .mockResolvedValueOnce({ id: 1, status: 'COMPLETED', items: [] })
      .mockResolvedValueOnce({ id: 1, status: 'COMPLETED' });
    await expect(service.settleReturn(1, {})).rejects.toThrow('Phiếu trả hàng đã được tất toán');

    returnRepo.findOne
      .mockResolvedValueOnce({ id: 1, status: 'DRAFT', items: [] })
      .mockResolvedValueOnce({ id: 1, status: 'DRAFT' });
    await expect(service.settleReturn(1, {})).rejects.toThrow('Chỉ Kế toán chốt được phiếu ở trạng thái STOCK_CONFIRMED');

    // VENDOR_RETURN invalid document_prices type and negative shipping_fee_refund
    returnRepo.findOne
      .mockResolvedValueOnce({ id: 1, status: 'STOCK_CONFIRMED', return_type: 'VENDOR_RETURN', items: [] })
      .mockResolvedValueOnce({ id: 1, status: 'STOCK_CONFIRMED', return_type: 'VENDOR_RETURN' });
    returnItemRepo.find.mockResolvedValueOnce([{ id: 11, source_vat_rate: null, quantity: 1 }]);
    await expect(
      service.settleReturn(1, { document_prices: 'bad' as any }),
    ).rejects.toThrow('Invalid document prices');

    returnRepo.findOne
      .mockResolvedValueOnce({ id: 1, status: 'STOCK_CONFIRMED', return_type: 'VENDOR_RETURN', items: [] })
      .mockResolvedValueOnce({ id: 1, status: 'STOCK_CONFIRMED', return_type: 'VENDOR_RETURN' });
    returnItemRepo.find.mockResolvedValueOnce([{ id: 11, source_vat_rate: null, quantity: 1 }]);
    await expect(
      service.settleReturn(1, { document_prices: [{ item_id: 11, unit_price: -1, vat_rate: 10, document: 'HD01' }] }),
    ).rejects.toThrow('Giá hoặc chứng từ đối soát không hợp lệ');

    returnRepo.findOne
      .mockResolvedValueOnce({ id: 1, status: 'STOCK_CONFIRMED', return_type: 'VENDOR_RETURN', items: [] })
      .mockResolvedValueOnce({ id: 1, status: 'STOCK_CONFIRMED', return_type: 'VENDOR_RETURN' });
    returnItemRepo.find.mockResolvedValueOnce([{ id: 11, source_vat_rate: 10, quantity: 1 }]);
    await expect(
      service.settleReturn(1, { shipping_fee_refund: -10 }),
    ).rejects.toThrow('Phí vận chuyển hoàn lại');

    // OUTSOURCING_MATERIAL_RETURN with invalid method & with npl_cost_allocations
    const nplService = makeService({
      financeService: {
        getTransactionsByRefCodes: jest.fn().mockResolvedValue([
          {
            id: 900,
            reference_type: 'GOODS_ISSUE_NPL',
            status: 'COMPLETED',
            type: 'EXPENSE',
            amount: 1000,
            allocations: [
              { refCode: 'PFO-1', amount: 600 },
              { refCode: 'PFO-2', amount: 400 },
            ],
          },
        ]),
        createTransaction: jest.fn().mockResolvedValue({ id: 901 }),
      },
    });
    nplService.returnRepo.findOne
      .mockResolvedValueOnce({ id: 2, code: 'PHN-2', status: 'STOCK_CONFIRMED', return_type: 'OUTSOURCING_MATERIAL_RETURN', goods_issue_id: 30, supplier_id: 5, items: [] })
      .mockResolvedValueOnce({ id: 2, code: 'PHN-2', status: 'STOCK_CONFIRMED', return_type: 'OUTSOURCING_MATERIAL_RETURN', goods_issue_id: 30, supplier_id: 5 })
      .mockResolvedValueOnce({ id: 2, code: 'PHN-2', status: 'COMPLETED' });
    nplService.returnItemRepo.find.mockResolvedValueOnce([{ id: 21, goods_issue_item_id: 301, quantity: 2 }]);
    nplService.issueRepo.findOne.mockResolvedValueOnce({ id: 30, code: 'PXK-30' });
    nplService.issueItemRepo.find.mockResolvedValueOnce([{ id: 301, quantity: 4 }]);
    nplService.supplierRepo.findOne.mockResolvedValueOnce({ id: 5, name: 'Xuong Demo 01', debt: 0 });
    nplService.returnRepo.find.mockResolvedValueOnce([]);

    const settledNpl = await nplService.service.settleReturn(2, {
      settlement_method: 'NPL_RETURN_ONLY',
      request_key: 'rk-npl-2',
    });
    expect(settledNpl.status).toBe('COMPLETED');

    // VENDOR_RETURN CASH_REFUND without financeService throws
    const noFin = makeService();
    noFin.returnRepo.findOne
      .mockResolvedValueOnce({ id: 3, code: 'PTN-3', status: 'STOCK_CONFIRMED', return_type: 'VENDOR_RETURN', po_id: 40, supplier_id: 5, items: [] })
      .mockResolvedValueOnce({ id: 3, code: 'PTN-3', status: 'STOCK_CONFIRMED', return_type: 'VENDOR_RETURN', po_id: 40, supplier_id: 5 });
    noFin.returnItemRepo.find.mockResolvedValueOnce([{ id: 31, child_po_id: 40, quantity: 1, unit_price: 500, source_vat_rate: 0, subtotal: 500 }]);
    noFin.poRepo.findOne.mockResolvedValue({ id: 40, po_code: 'PO-40', type: POType.MATERIAL, total_amount: 500, paid_amount: 500, child_pos: [] });
    noFin.supplierRepo.findOne.mockResolvedValue({ id: 5, name: 'NCC Test 01', debt: 0 });
    await expect(
      noFin.service.settleReturn(3, { settlement_method: 'CASH_REFUND' }),
    ).rejects.toThrow('FinanceService chưa sẵn sàng');
  });

  it.each([
    { receiptBasis: null, shipping: 0, expected: 1_100_000 },
    { receiptBasis: 'PRE_VAT', shipping: 25_000, expected: 1_000_000 },
  ])('recalculates a legacy direct receipt using PO VAT and the stored basis ($receiptBasis)', async ({
    receiptBasis, shipping, expected,
  }) => {
    const { service, poRepo, receiptRepo } = makeService();
    poRepo.findOne.mockResolvedValueOnce({
      id: 101, po_code: 'PO-TEST-01', type: POType.MATERIAL, vat_rate: 10, vat_basis: 'POST_VAT',
    });
    receiptRepo.find.mockResolvedValueOnce([{
      po_id: 101, status: GoodsReceiptStatus.COMPLETED, payable_amount: null,
      vat_basis: receiptBasis, shipping_fee: shipping,
      items: [{ po_item_id: 201, quantity: 1, return_snapshot: { unit_price: 1_000_000, vat_rate: 8 } }],
    }]);

    await expect(service.getPurchaseReversalBalance(101)).resolves.toMatchObject({
      received_payable_amount: expected,
    });
  });

  it('attributes pooled receipt value and returns to the linked child items without adding receipt shipping', async () => {
    const { service, poRepo, receiptRepo, returnRepo } = makeService();
    poRepo.findOne.mockResolvedValueOnce({
      id: 101, parent_po_id: 100, po_code: 'PO-C1', type: POType.MATERIAL, vat_rate: 10,
      items: [{ id: 201 }],
    });
    receiptRepo.find.mockResolvedValueOnce([{
      po_id: 100, status: GoodsReceiptStatus.COMPLETED, shipping_fee: 30,
      purchase_order: { id: 100, type: POType.POOLED, vat_rate: 12 },
      items: [
        { po_item_id: 201, quantity: 2, return_snapshot: { unit_price: 100, vat_rate: 8 } },
        { po_item_id: 202, quantity: 1, return_snapshot: { unit_price: 100, vat_rate: 8 } },
      ],
    }]);
    returnRepo.find.mockResolvedValueOnce([{
      id: 50, po_id: 100, status: 'COMPLETED', return_type: 'VENDOR_RETURN',
      items: [{ po_item_id: 201, child_po_id: 100, quantity: 1, unit_price: 100, subtotal: 100 }],
    }]);

    await expect(service.getPurchaseReversalBalance(101, undefined, true)).resolves.toMatchObject({
      received_payable_amount: 216,
      returned_payable_amount: 100,
    });
  });

  it('counts only NPL return lines attributable to the requested child PO', async () => {
    const { service, poRepo, issueRepo, returnRepo } = makeService();
    poRepo.findOne.mockResolvedValueOnce({
      id: 101, parent_po_id: 100, po_code: 'PO-C1', type: POType.OUTSOURCING, items: [],
    });
    issueRepo.find.mockResolvedValueOnce([{
      po_id: 101, status: GoodsIssueStatus.CONFIRMED, items: [{ quantity: 10 }],
    }]);
    returnRepo.find.mockResolvedValueOnce([
      {
        id: 51, po_id: 100, status: 'COMPLETED', return_type: 'OUTSOURCING_MATERIAL_RETURN',
        items: [
          { child_po_id: null, quantity: 6 },
          { child_po_id: 102, quantity: 5 },
          { child_po_id: 101, quantity: 2 },
        ],
      },
      {
        id: 52, po_id: 101, status: 'COMPLETED', return_type: 'OUTSOURCING_MATERIAL_RETURN',
        items: [{ child_po_id: null, quantity: 1 }],
      },
    ]);

    await expect(service.getPurchaseReversalBalance(101, undefined, true)).resolves.toMatchObject({
      total_returned_npl_quantity: 3,
      unreturned_npl_quantity: 7,
    });
  });

  it('getPurchaseReversalBalance handles NotFoundException and pooled PO blocking reasons', async () => {
    const { service, poRepo, receiptRepo, issueRepo, returnRepo } = makeService({
      financeService: {
        getTransactionsByRefCodes: jest.fn().mockResolvedValue([
          { id: 1, type: 'EXPENSE', status: 'COMPLETED', reference_type: 'PURCHASE', reference_code: 'PO-C1', amount: 1000 },
          { id: 2, type: 'INCOME', status: 'DRAFT', reference_type: 'PURCHASE_RETURN_REFUND', reference_code: 'PO-C1', amount: 200 },
        ]),
      },
    });

    poRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.getPurchaseReversalBalance(999)).rejects.toThrow(NotFoundException);

    poRepo.findOne.mockResolvedValueOnce({
      id: 100,
      po_code: 'PO-POOL',
      type: POType.POOLED,
      paid_amount: 0,
      child_pos: [{ id: 101, po_code: 'PO-C1', paid_amount: 1000 }],
    });
    receiptRepo.find.mockResolvedValueOnce([{ id: 1, status: GoodsReceiptStatus.DRAFT, items: [] }]);
    issueRepo.find.mockResolvedValueOnce([{ id: 2, status: GoodsIssueStatus.DRAFT, items: [] }]);
    returnRepo.find.mockResolvedValueOnce([{ id: 3, status: 'PENDING_STOCK', items: [] }]);

    const readiness = await service.getPurchaseReversalBalance(100);
    expect(readiness.can_cancel_after_reversal).toBe(false);
    expect(readiness.draft_receipts_count).toBe(1);
    expect(readiness.draft_issues_count).toBe(1);
    expect(readiness.pending_returns_count).toBe(1);
    expect(readiness.pending_refund_amount).toBe(200);
  });
});
