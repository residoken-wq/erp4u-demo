import { BadRequestException } from '@nestjs/common';
import { PurchasingService } from '../purchasing.service';
import { PurchaseOrder, POStatus, POType } from '../entities/purchase-order.entity';
import { GoodsReceiptStatus } from '../../inventory/entities/goods-receipt.entity';

describe('PurchasingService — close short-shipped PO, revert to draft, net payable completion', () => {
  let service: PurchasingService;
  let po: any;
  let receiptCounts: Record<string, number>;
  let issueCount: number;
  let balance: any;
  let poRepo: any;
  let systemService: any;
  let planningService: any;

  const actor = { id: 7, username: 'test.user01' };

  beforeEach(() => {
    po = {
      id: 10, po_code: 'PO-TEST-01', status: POStatus.PARTIAL_DELIVERED, type: POType.MATERIAL,
      total_amount: 1000, paid_amount: 0, pfo_id: null, delivery_info: null,
    };
    receiptCounts = { [GoodsReceiptStatus.COMPLETED]: 1, [GoodsReceiptStatus.DRAFT]: 0 };
    issueCount = 0;
    balance = { received_payable_amount: 600, returned_payable_amount: 0 };

    const receiptRepo = {
      count: jest.fn(async ({ where }: any) => {
        if (typeof where.status === 'string') return receiptCounts[where.status] ?? 0;
        return receiptCounts[GoodsReceiptStatus.COMPLETED] + receiptCounts[GoodsReceiptStatus.DRAFT];
      }),
    };
    const issueRepo = { count: jest.fn(async () => issueCount) };
    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity === PurchaseOrder) return poRepo;
        if (entity === 'GoodsReceipt') return receiptRepo;
        if (entity === 'GoodsIssue') return issueRepo;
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

    it('completes the PO, stores reason/actor/time and logs the action', async () => {
      const saved = await service.closeShortPO(10, ' NCC hết hàng ', actor);
      expect(saved.status).toBe(POStatus.COMPLETED);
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
      ['a goods issue', () => { issueCount = 1; }],
      ['a payment', () => { po.paid_amount = 100; }],
    ])('rejects when the PO has %s', async (_label, arrange) => {
      arrange();
      await expect(service.revertPOToDraft(10, 'Sai đơn giá', actor)).rejects.toThrow(BadRequestException);
      expect(poRepo.save).not.toHaveBeenCalled();
    });

    it.each([POStatus.DRAFT, POStatus.PARTIAL_DELIVERED, POStatus.DELIVERED, POStatus.COMPLETED, POStatus.CANCELLED])(
      'rejects reverting from %s',
      async status => {
        po.status = status;
        await expect(service.revertPOToDraft(10, 'Sai đơn giá', actor)).rejects.toThrow(BadRequestException);
      },
    );
  });
});
