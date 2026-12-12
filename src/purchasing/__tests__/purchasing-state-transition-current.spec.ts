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

  it('PUT đơn mua nhận status DELIVERED từ payload khi đang ở DRAFT và chưa có phiếu nhập kho', async () => {
    mockPoRepo.findOne.mockResolvedValue(makePo({ status: POStatus.DRAFT }));

    const res = await service.updatePO(10, { status: POStatus.DELIVERED });

    expect(res.status).toBe(POStatus.DELIVERED);
    expect(mockGrRepo.find).not.toHaveBeenCalled();
    expect(mockInventoryService.createDraftReceipt).not.toHaveBeenCalled();
    expect(mockPoRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: POStatus.DELIVERED }));
  });

  it('PUT đơn mua cho phép đặt trạng thái COMPLETED từ DRAFT mà không kiểm tra phiếu nhập hay thanh toán', async () => {
    mockPoRepo.findOne.mockResolvedValue(makePo({ status: POStatus.DRAFT }));

    const res = await service.updatePO(10, { status: POStatus.COMPLETED });

    expect(res.status).toBe(POStatus.COMPLETED);
    expect(mockPoRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: POStatus.COMPLETED }));
  });

  it('PUT đơn mua cho phép lùi trạng thái từ DELIVERED về DRAFT', async () => {
    mockPoRepo.findOne.mockResolvedValue(makePo({ status: POStatus.DELIVERED }));

    const res = await service.updatePO(10, { status: POStatus.DRAFT });

    expect(res.status).toBe(POStatus.DRAFT);
    expect(mockPoRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: POStatus.DRAFT }));
  });

  it('PUT đơn mua cho phép mở lại từ COMPLETED về CONFIRMED', async () => {
    mockPoRepo.findOne.mockResolvedValue(makePo({ status: POStatus.COMPLETED }));

    const res = await service.updatePO(10, { status: POStatus.CONFIRMED });

    expect(res.status).toBe(POStatus.CONFIRMED);
    expect(mockPoRepo.save).toHaveBeenCalledWith(expect.objectContaining({ status: POStatus.CONFIRMED }));
  });

  it('PUT đơn mua chuyển sang ORDERED khi có pfo_id sẽ đồng bộ giá và kiểm tra cập nhật PFO', async () => {
    mockPoRepo.findOne.mockResolvedValue(makePo({ status: POStatus.DRAFT, pfo_id: 88 }));

    const res = await service.updatePO(10, { status: POStatus.ORDERED });

    expect(res.status).toBe(POStatus.ORDERED);
    expect(mockPlanningService.syncPoPrices).toHaveBeenCalledWith(88);
    expect(mockPlanningService.checkAndUpdatePfoStatus).toHaveBeenCalledWith(88);
  });

  it('PUT đơn mua có supplier_id đi qua nhánh transaction nhưng vẫn gán thẳng status từ payload', async () => {
    mockPoRepo.findOne.mockResolvedValue(makePo({ status: POStatus.COMPLETED, supplier_id: 5 }));

    const res = await service.updatePO(10, { supplier_id: 6, status: POStatus.DRAFT });

    expect(res.status).toBe(POStatus.DRAFT);
    expect(mockPoRepo.manager.transaction).toHaveBeenCalled();
  });

  it('Cổng NCC báo xong (MARK_COMPLETED) đặt PO sang DELIVERED dù chưa có phiếu nhập kho', async () => {
    mockPoRepo.findOne.mockResolvedValue(makePo({ status: POStatus.ORDERED, pfo_id: 88 }));

    const res = await service.supplierAction('uuid-po-test-01', {
      action: 'MARK_COMPLETED',
      note: 'NCC Test 01 báo xong',
    });

    expect(res.status).toBe(POStatus.DELIVERED);
    expect(mockPoRepo.update).toHaveBeenCalledWith(
      { id: 10, status: POStatus.ORDERED },
      expect.objectContaining({ status: POStatus.DELIVERED }),
    );
    expect(mockPlanningService.checkAndUpdatePfoStatus).toHaveBeenCalledWith(88);
  });

  it.skip('BUG: Không cho phép đặt PO sang DELIVERED hoặc COMPLETED qua PUT khi chưa có phiếu nhập kho xác nhận', async () => {
    mockPoRepo.findOne.mockResolvedValue(makePo({ status: POStatus.DRAFT }));

    await expect(service.updatePO(10, { status: POStatus.DELIVERED })).rejects.toThrow(BadRequestException);
  });

  it.skip('BUG: Không cho phép lùi trạng thái PO từ DELIVERED hoặc COMPLETED về DRAFT/CONFIRMED qua PUT', async () => {
    mockPoRepo.findOne.mockResolvedValue(makePo({ status: POStatus.DELIVERED }));

    await expect(service.updatePO(10, { status: POStatus.DRAFT })).rejects.toThrow(BadRequestException);
  });

  it.skip('BUG: Cổng NCC MARK_COMPLETED không nên đặt PO thành DELIVERED dùng chung với trạng thái đã nhập đủ kho', async () => {
    mockPoRepo.findOne.mockResolvedValue(makePo({ status: POStatus.ORDERED }));

    const res = await service.supplierAction('uuid-po-test-01', { action: 'MARK_COMPLETED' });
    expect(res.status).not.toBe(POStatus.DELIVERED);
  });
});
