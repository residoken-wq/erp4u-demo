import { BadRequestException } from '@nestjs/common';
import { PurchasingService } from '../purchasing.service';
import { PurchaseOrder, POStatus, POType } from '../entities/purchase-order.entity';
import { PurchaseOrderItem } from '../entities/purchase-order-item.entity';
import { GoodsIssue } from '../../inventory/entities/goods-issue.entity';

describe('PurchasingService — Hành vi chuyển trạng thái hiện tại qua updatePO và supplierAction (TEST-COV14)', () => {
  let service: PurchasingService;
  let mockPoRepo: any;
  let mockPoItemRepo: any;
  let mockGrRepo: any;
  let mockGiRepo: any;
  let mockInventoryService: any;
  let mockPlanningService: any;

  const makePo = (overrides: Partial<any> = {}) => ({
    id: 10,
    po_code: 'PO-TEST-01',
    uuid: 'uuid-po-test-01',
    status: POStatus.DRAFT,
    type: POType.MATERIAL,
    supplier_id: 5,
    supplier: { id: 5, name: 'NCC Test 01' },
    pfo_id: null,
    parent_po_id: null,
    items: [],
    ...overrides,
  });

  beforeEach(() => {
    mockPoItemRepo = {
      findBy: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (items) => items),
    };
    mockGrRepo = {
      find: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue({ affected: 0 }),
    };
    mockGiRepo = {
      find: jest.fn().mockResolvedValue([]),
    };

    const manager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity === PurchaseOrder) return mockPoRepo;
        if (entity === PurchaseOrderItem) return mockPoItemRepo;
        if (entity === GoodsIssue) return mockGiRepo;
        return { findOne: jest.fn().mockResolvedValue(null) };
      }),
    };

    mockPoRepo = {
      findOne: jest.fn(),
      save: jest.fn(async (po) => po),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      manager: {
        ...manager,
        transaction: jest.fn(async (cb: any) => cb(manager)),
      },
    };

    mockInventoryService = {
      adjustStock: jest.fn(),
      createDraftReceipt: jest.fn(),
      confirmReceipt: jest.fn(),
    };

    mockPlanningService = {
      syncPoPrices: jest.fn().mockResolvedValue(undefined),
      checkAndUpdatePfoStatus: jest.fn().mockResolvedValue(undefined),
    };

    service = new PurchasingService(
      mockPoRepo,
      mockPoItemRepo,
      mockGrRepo,
      mockInventoryService,
      {} as any,
      {} as any,
      mockPlanningService,
      {} as any,
    );
  });

  it.each([POStatus.DELIVERED, POStatus.COMPLETED, POStatus.CONFIRMED, POStatus.CANCELLED])(
    'rejects changing PO status to %s in a general update',
    async status => {
      mockPoRepo.findOne.mockResolvedValue(makePo());
      await expect(service.updatePO(10, { status })).rejects.toThrow(BadRequestException);
      expect(mockPoRepo.save).not.toHaveBeenCalled();
    },
  );

  it.each([POStatus.CONFIRMED, POStatus.ORDERED, POStatus.PARTIAL_DELIVERED])(
    '32-09: a material PO in %s requires warehouse confirmation for DELIVERED',
    async status => {
      const po = makePo({ status });
      mockPoRepo.findOne.mockResolvedValue(po);
      await expect(service.transitionPO(10, POStatus.DELIVERED)).rejects.toMatchObject({
        status: 400, message: 'Đơn mua được cập nhật trạng thái giao hàng khi xác nhận phiếu nhập kho.',
      });
      expect(po.status).toBe(status);
      expect(mockPoRepo.save).not.toHaveBeenCalled();
    },
  );

  it('rejects delivering a draft PO through the status action', async () => {
    mockPoRepo.findOne.mockResolvedValue(makePo({ type: POType.OUTSOURCING }));
    await expect(service.transitionPO(10, POStatus.DELIVERED)).rejects.toThrow(BadRequestException);
    expect(mockPoRepo.save).not.toHaveBeenCalled();
  });

  it('syncs the linked PFO after ordering a confirmed PO', async () => {
    mockPoRepo.findOne.mockResolvedValue(makePo({ status: POStatus.CONFIRMED, pfo_id: 88 }));
    await expect(service.transitionPO(10, POStatus.ORDERED)).resolves.toMatchObject({ status: POStatus.ORDERED });
    expect(mockPlanningService.syncPoPrices).toHaveBeenCalledWith(88);
    expect(mockPlanningService.checkAndUpdatePfoStatus).toHaveBeenCalledWith(88);
  });

  it('Cổng NCC MARK_COMPLETED ghi nhận completed_at nhưng không đặt PO thành DELIVERED khi chưa nhập kho', async () => {
    mockPoRepo.findOne.mockResolvedValue(makePo({ status: POStatus.ORDERED, pfo_id: 88 }));

    const res = await service.supplierAction('uuid-po-test-01', {
      action: 'MARK_COMPLETED',
      note: 'NCC Test 01 báo xong',
    });

    expect(res.status).toBe(POStatus.ORDERED);
    expect(res.status).not.toBe(POStatus.DELIVERED);
    expect(res.outsourcing_delivery_info?.completed_at).toBeTruthy();
    expect(res.outsourcing_delivery_info?.completion_note).toBe('NCC Test 01 báo xong');
    expect(mockPoRepo.update).toHaveBeenCalledWith(
      { id: 10, status: POStatus.ORDERED },
      expect.objectContaining({
        status: POStatus.ORDERED,
        outsourcing_delivery_info: expect.objectContaining({
          completed_at: expect.any(String),
          completion_note: 'NCC Test 01 báo xong',
        }),
      }),
    );
    expect(mockPlanningService.checkAndUpdatePfoStatus).toHaveBeenCalledWith(88);
  });

  it('Cổng NCC MARK_COMPLETED từ chối báo hoàn thành lần 2 nếu đã completed_at', async () => {
    mockPoRepo.findOne.mockResolvedValue(
      makePo({
        status: POStatus.ORDERED,
        outsourcing_delivery_info: { completed_at: '2026-12-15T00:00:00.000Z' },
      }),
    );

    await expect(
      service.supplierAction('uuid-po-test-01', { action: 'MARK_COMPLETED' }),
    ).rejects.toThrow(BadRequestException);
    expect(mockPoRepo.update).not.toHaveBeenCalled();
  });
});
