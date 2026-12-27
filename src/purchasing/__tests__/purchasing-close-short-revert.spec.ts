import { BadRequestException } from '@nestjs/common';
import { PurchasingService } from '../purchasing.service';
import { PurchaseOrder, POStatus, POType } from '../entities/purchase-order.entity';
import { Supplier } from '../../suppliers/supplier.entity';
import { GoodsReceipt, GoodsReceiptStatus } from '../../inventory/entities/goods-receipt.entity';
import { GoodsIssue, GoodsIssueType } from '../../inventory/entities/goods-issue.entity';
import { Transaction } from '../../finance/transaction.entity';
import { ProductionFulfillmentOrder } from '../../planning/pfo.entity';
import { In, IsNull } from 'typeorm';

describe('PurchasingService — close short-shipped PO, revert to draft, net payable completion', () => {
  let service: PurchasingService;
  let po: any;
  let receiptCounts: Record<string, number>;
  let issueRepo: { count: jest.Mock };
  let transactionRepo: { count: jest.Mock };
  let balance: any;
  let poRepo: any;
  let supplierRepo: any;
  let systemService: any;
  let planningService: any;

  const actor = { id: 7, username: 'test.user01' };

  beforeEach(() => {
    po = {
      id: 10, po_code: 'PO-TEST-01', status: POStatus.PARTIAL_DELIVERED, type: POType.MATERIAL,
      total_amount: 1000, paid_amount: 0, pfo_id: null, delivery_info: null,
    };
    receiptCounts = { [GoodsReceiptStatus.COMPLETED]: 1, [GoodsReceiptStatus.DRAFT]: 0 };
    balance = { received_payable_amount: 600, returned_payable_amount: 0 };

    const receiptRepo = {
      count: jest.fn(async ({ where }: any) => {
        if (typeof where.status === 'string') return receiptCounts[where.status] ?? 0;
        return receiptCounts[GoodsReceiptStatus.COMPLETED] + receiptCounts[GoodsReceiptStatus.DRAFT];
      }),
    };
    issueRepo = { count: jest.fn().mockResolvedValue(0) };
    transactionRepo = { count: jest.fn().mockResolvedValue(0) };
    supplierRepo = { findOne: jest.fn().mockResolvedValue({ id: 7 }) };
    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity === PurchaseOrder) return poRepo;
        if (entity === Supplier) return supplierRepo;
        if (entity === 'GoodsReceipt' || entity === GoodsReceipt) return receiptRepo;
        if (entity === GoodsIssue) return issueRepo;
        if (entity === Transaction) return transactionRepo;
        if (entity === ProductionFulfillmentOrder) return { findOne: jest.fn().mockResolvedValue({ id: 12 }) };
        return {};
      }),
    };
    poRepo = {
      findOne: jest.fn(async () => po),
      save: jest.fn(async (entity) => entity),
      manager: { transaction: jest.fn(async (cb: any) => cb(manager)) },
    };
    systemService = { logAction: jest.fn().mockResolvedValue({}) };
    planningService = { checkAndUpdatePfoStatus: jest.fn(), syncPoPrices: jest.fn() };
    const purchaseReturnsService = { getPurchaseReversalBalance: jest.fn(async () => balance) };

    service = new PurchasingService(
      poRepo, {} as any, {} as any, {} as any, {} as any, {} as any,
      planningService, {} as any, systemService, purchaseReturnsService as any,
    );
  });

  describe('closeShortPO', () => {
    it('requires a non-empty reason', async () => {
      await expect(service.closeShortPO(10, '   ', actor)).rejects.toThrow(BadRequestException);
      expect(poRepo.save).not.toHaveBeenCalled();
    });

    it('requires at least one confirmed goods receipt', async () => {
      receiptCounts[GoodsReceiptStatus.COMPLETED] = 0;
      await expect(service.closeShortPO(10, 'NCC hết hàng', actor)).rejects.toThrow(BadRequestException);
    });

    it('rejects fully delivered or completed POs', async () => {
      po.status = POStatus.DELIVERED;
      await expect(service.closeShortPO(10, 'NCC hết hàng', actor)).rejects.toThrow(BadRequestException);
    });

    it('rejects while draft receipts remain', async () => {
      receiptCounts[GoodsReceiptStatus.DRAFT] = 1;
      await expect(service.closeShortPO(10, 'NCC hết hàng', actor)).rejects.toThrow(BadRequestException);
    });

    it('locks the supplier then all grouped PO IDs in ascending order and rejects closing a child', async () => {
      po.supplier_id = 7;
      po.parent_po_id = 20;
      const sibling = { id: 2, parent_po_id: 20, supplier_id: 7 };
      const parent = { id: 20, type: POType.POOLED, supplier_id: 7, child_pos: [po, sibling] };
      const locks: string[] = [];
      supplierRepo.findOne.mockImplementation(async () => { locks.push('supplier:7'); return { id: 7 }; });
      poRepo.findOne.mockImplementation(async ({ where, lock }) => {
        if (lock) locks.push(`po:${where.id}`);
        return [po, sibling, parent].find(order => order.id === where.id);
      });
      await expect(service.closeShortPO(10, 'NCC hết hàng', actor)).rejects.toThrow(/PO gộp/);
      expect(locks).toEqual(['supplier:7', 'po:2', 'po:10', 'po:20']);
      expect(poRepo.save).not.toHaveBeenCalled();
    });

    it('completes the PO, stores reason/actor/time and logs the action', async () => {
      po.paid_amount = 200;
      balance.returned_payable_amount = 100;
      const saved = await service.closeShortPO(10, ' NCC hết hàng ', actor);
      expect(saved.status).toBe(POStatus.COMPLETED);
      expect(saved.remaining_amount).toBe(300);
      expect(saved.delivery_info.short_close).toMatchObject({
        reason: 'NCC hết hàng',
        closed_by: { id: 7, username: 'test.user01' },
        previous_status: POStatus.PARTIAL_DELIVERED,
        received_payable_amount: 600,
      });
      expect(typeof saved.delivery_info.short_close.closed_at).toBe('string');
      expect(systemService.logAction).toHaveBeenCalledWith(
        'PURCHASE', 'CLOSE_SHORT', expect.stringContaining('NCC hết hàng'),
        7, 'test.user01', '10', expect.objectContaining({ reason: 'NCC hết hàng' }),
        undefined, undefined, expect.anything(),
      );
      const replay = await service.closeShortPO(10, '', actor);
      expect(replay).toEqual(saved);
      expect(poRepo.save).toHaveBeenCalledTimes(1);
      expect(systemService.logAction).toHaveBeenCalledTimes(1);
    });

    it('closes at the displayed net payable when the received amount is unknown', async () => {
      balance.received_payable_amount = null;
      const netPayable = await service.getPoNetPayable(po);
      expect(netPayable).toBe(0);

      const saved = await service.closeShortPO(10, 'NCC hết hàng', actor);
      expect(saved.remaining_amount).toBe(netPayable);
      expect(saved.delivery_info.short_close.received_payable_amount).toBe(0);
      expect(await service.getPoNetPayable(saved)).toBe(netPayable);
    });

    it('does not add pooled receipt shipping to the received value cap or net payable', async () => {
      po.paid_amount = 100;
      balance = {
        received_payable_amount: 1200,
        returned_payable_amount: 50,
        debt_allocated_payable_amount: 25,
        pooled_receipt_shipping_amount: 80,
      };
      const netPayable = await service.getPoNetPayable(po);
      expect(netPayable).toBe(825);

      const saved = await service.closeShortPO(10, 'NCC hết hàng', actor);
      expect(saved.remaining_amount).toBe(netPayable);
      expect(saved.delivery_info.short_close.received_payable_amount).toBe(1000);
    });
  });

  describe('transitionPO COMPLETED uses net payable', () => {
    beforeEach(() => { po.status = POStatus.DELIVERED; });

    it('allows completion when received value minus returns is paid, even below PO total', async () => {
      po.paid_amount = 500;
      balance = { received_payable_amount: 600, returned_payable_amount: 100 };
      await expect(service.transitionPO(10, POStatus.COMPLETED)).resolves.toMatchObject({ status: POStatus.COMPLETED });
    });

    it('rejects completion while net payable remains', async () => {
      po.paid_amount = 400;
      await expect(service.transitionPO(10, POStatus.COMPLETED)).rejects.toThrow(BadRequestException);
    });
  });

  describe('revertPOToDraft', () => {
    beforeEach(() => {
      po.status = POStatus.CONFIRMED;
      receiptCounts[GoodsReceiptStatus.COMPLETED] = 0;
    });

    it('requires a reason', async () => {
      await expect(service.revertPOToDraft(10, '', actor)).rejects.toThrow(BadRequestException);
    });

    it('reverts to DRAFT and logs actor/reason when nothing was received or paid', async () => {
      const saved = await service.revertPOToDraft(10, 'Sai đơn giá', actor);
      expect(saved.status).toBe(POStatus.DRAFT);
      expect(systemService.logAction).toHaveBeenCalledWith(
        'PURCHASE', 'REVERT_STATUS', expect.any(String), 7, 'test.user01', '10',
        expect.objectContaining({ from: POStatus.CONFIRMED, to: POStatus.DRAFT, reason: 'Sai đơn giá' }),
        undefined, undefined, expect.anything(),
      );
    });

    it.each([
      ['a goods receipt', () => { receiptCounts[GoodsReceiptStatus.DRAFT] = 1; }],
      ['a goods issue', () => { issueRepo.count.mockResolvedValue(1); }],
      ['a payment', () => { po.paid_amount = 100; }],
    ])('rejects when the PO has %s', async (_label, arrange) => {
      arrange();
      await expect(service.revertPOToDraft(10, 'Sai đơn giá', actor)).rejects.toThrow(BadRequestException);
      expect(poRepo.save).not.toHaveBeenCalled();
    });

    it('checks outsourced draft and posted issues linked through the PFO and supplier', async () => {
      Object.assign(po, { type: POType.OUTSOURCING, pfo_id: 12, supplier_id: 7 });
      issueRepo.count.mockImplementation(async ({ where }) => where.some((condition: any) =>
        condition.po_id?.type === 'isNull' && condition.pfo_id === 12 && condition.supplier_id === 7) ? 1 : 0);
      await expect(service.revertPOToDraft(10, 'Sai đơn giá', actor)).rejects.toThrow(/phiếu xuất gia công/);
      expect(issueRepo.count).toHaveBeenCalledWith({ where: [
        { po_id: 10 },
        { po_id: IsNull(), type: GoodsIssueType.OUTSOURCING, pfo_id: 12, supplier_id: 7 },
      ] });
      expect(poRepo.save).not.toHaveBeenCalled();
    });

    it('blocks a draft transaction whose allocation references the PO', async () => {
      const allocation = JSON.stringify([{ po_id: 10 }]);
      transactionRepo.count.mockImplementation(async ({ where }) =>
        where.some((condition: any) => condition.status?.value.includes('DRAFT') &&
          condition.allocations?.objectLiteralParameters.purchaseLinks.includes(allocation)) ? 1 : 0);
      await expect(service.revertPOToDraft(10, 'Sai đơn giá', actor)).rejects.toThrow(/phiếu nháp/);
      expect(transactionRepo.count).toHaveBeenCalledWith({ where: expect.arrayContaining([
        { status: In(['DRAFT', 'COMPLETED']), reference_code: In(['PO-TEST-01']) },
        expect.objectContaining({ status: In(['DRAFT', 'COMPLETED']), allocations: expect.anything() }),
      ]) });
      expect(poRepo.save).not.toHaveBeenCalled();
    });

    it('returns the draft and tries PFO synchronization again after a failed sync', async () => {
      po.pfo_id = 12;
      planningService.checkAndUpdatePfoStatus.mockRejectedValueOnce(new Error('sync failed'));
      await expect(service.revertPOToDraft(10, 'Sai đơn giá', actor)).resolves.toMatchObject({ status: POStatus.DRAFT });
      await expect(service.revertPOToDraft(10, '', actor)).resolves.toMatchObject({ status: POStatus.DRAFT });
      expect(planningService.checkAndUpdatePfoStatus).toHaveBeenCalledTimes(2);
      expect(poRepo.save).toHaveBeenCalledTimes(1);
      expect(systemService.logAction).toHaveBeenCalledTimes(1);
    });

    it.each([POStatus.PARTIAL_DELIVERED, POStatus.DELIVERED, POStatus.COMPLETED, POStatus.CANCELLED])(
      'rejects reverting from %s',
      async status => {
        po.status = status;
        await expect(service.revertPOToDraft(10, 'Sai đơn giá', actor)).rejects.toThrow(BadRequestException);
      },
    );
  });

  it('ignores client short-close data and preserves the marker written by the action', async () => {
    const deliveryInfo = { tracking: 'DEMO', short_close: { reason: 'Thông tin từ client' } };
    await expect(service.updatePO(10, { delivery_info: deliveryInfo }))
      .resolves.toMatchObject({ delivery_info: { tracking: 'DEMO' } });
    expect(po.delivery_info).not.toHaveProperty('short_close');
    const closed = await service.closeShortPO(10, 'NCC hết hàng', actor);
    await expect(service.updatePO(10, { delivery_info: deliveryInfo }))
      .resolves.toMatchObject({ delivery_info: { tracking: 'DEMO', short_close: closed.delivery_info.short_close } });
  });
});
