import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { WarehousesService } from '../warehouses.service';
import { WarehouseType } from '../entities/warehouse.entity';

describe('WarehousesService remove (TEST-COV10)', () => {
  let service: WarehousesService;
  let mockWarehouseRepo: any;
  let mockStockRepo: any;
  let mockHistoryRepo: any;
  let mockVoucherRepo: any;
  let mockVoucherItemRepo: any;
  let mockProdOrderRepo: any;
  let mockActivityLogRepo: any;
  let docRepos: Record<string, { count: jest.Mock }>;

  const customWarehouse = {
    id: 20,
    code: 'KHO_TEST_01',
    name: 'Kho Test 01',
    type: WarehouseType.GENERAL,
    allowed_types: ['PRODUCT', 'MATERIAL'],
    is_system: false,
    is_active: true,
  };

  beforeEach(() => {
    mockVoucherItemRepo = { count: jest.fn().mockResolvedValue(0) };
    mockProdOrderRepo = { count: jest.fn().mockResolvedValue(0) };
    mockStockRepo = { count: jest.fn().mockResolvedValue(0) };
    mockHistoryRepo = { count: jest.fn().mockResolvedValue(0) };
    mockVoucherRepo = { count: jest.fn().mockResolvedValue(0) };
    mockActivityLogRepo = {
      create: jest.fn((x: any) => x),
      save: jest.fn(async (x: any) => x),
    };

    docRepos = {
      PurchaseReturn: { count: jest.fn().mockResolvedValue(0) },
      PurchaseReturnItem: { count: jest.fn().mockResolvedValue(0) },
      SalesReturn: { count: jest.fn().mockResolvedValue(0) },
      SalesReturnItem: { count: jest.fn().mockResolvedValue(0) },
      SalesReturnStockLine: { count: jest.fn().mockResolvedValue(0) },
      SalesIssueAllocation: { count: jest.fn().mockResolvedValue(0) },
    };

    const txManager: any = {
      getRepository: jest.fn((entity: any) => {
        const name = entity?.name || entity;
        if (name === 'Warehouse') return mockWarehouseRepo;
        if (name === 'InventoryStock') return mockStockRepo;
        if (name === 'StockHistory') return mockHistoryRepo;
        if (name === 'InventoryVoucher') return mockVoucherRepo;
        if (name === 'InventoryVoucherItem') return mockVoucherItemRepo;
        if (name === 'ProductionOrder') return mockProdOrderRepo;
        if (name === 'ActivityLog') return mockActivityLogRepo;
        if (docRepos[name]) return docRepos[name];
        throw Object.assign(new Error(`No metadata for "${name}" was found.`), { name: 'EntityMetadataNotFoundError' });
      }),
    };

    mockWarehouseRepo = {
      findOne: jest.fn(),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      manager: {
        transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(txManager)),
      },
    };

    service = new WarehousesService(
      mockWarehouseRepo,
      mockStockRepo,
      mockHistoryRepo,
      mockVoucherRepo,
    );
  });

  it('ném NotFoundException khi kho không tồn tại', async () => {
    mockWarehouseRepo.findOne.mockResolvedValue(null);

    await expect(service.remove(999)).rejects.toThrow(NotFoundException);
    expect(mockWarehouseRepo.delete).not.toHaveBeenCalled();
  });

  it('chặn xóa kho hệ thống (is_system = true)', async () => {
    mockWarehouseRepo.findOne.mockResolvedValue({
      ...customWarehouse,
      id: 1,
      code: 'KHO_TP',
      is_system: true,
    });

    await expect(service.remove(1)).rejects.toThrow(BadRequestException);
    expect(mockStockRepo.count).not.toHaveBeenCalled();
    expect(mockWarehouseRepo.delete).not.toHaveBeenCalled();
  });

  it('chặn xóa kho khi có bất kỳ dòng tồn kho nào (kể cả tồn bằng 0)', async () => {
    mockWarehouseRepo.findOne.mockResolvedValue({ ...customWarehouse });
    mockStockRepo.count.mockResolvedValue(1);

    await expect(service.remove(20)).rejects.toThrow(ConflictException);
    expect(mockStockRepo.count).toHaveBeenCalledWith({ where: { warehouse_code: 'KHO_TEST_01' } });
    expect(mockWarehouseRepo.delete).not.toHaveBeenCalled();
  });

  it('chặn xóa kho khi đã phát sinh lịch sử kho', async () => {
    mockWarehouseRepo.findOne.mockResolvedValue({ ...customWarehouse });
    mockHistoryRepo.count.mockResolvedValue(2);

    await expect(service.remove(20)).rejects.toThrow(ConflictException);
    expect(mockHistoryRepo.count).toHaveBeenCalledWith({ where: { warehouse: 'KHO_TEST_01' } });
    expect(mockWarehouseRepo.delete).not.toHaveBeenCalled();
  });

  it('chặn xóa kho khi đã phát sinh phiếu kho', async () => {
    mockWarehouseRepo.findOne.mockResolvedValue({ ...customWarehouse });
    mockVoucherRepo.count.mockResolvedValue(1);

    await expect(service.remove(20)).rejects.toThrow(ConflictException);
    expect(mockVoucherRepo.count).toHaveBeenCalledWith({ where: { warehouse_code: 'KHO_TEST_01' } });
    expect(mockWarehouseRepo.delete).not.toHaveBeenCalled();
  });

  it('chặn xóa kho khi đã phát sinh dòng phiếu kho', async () => {
    mockWarehouseRepo.findOne.mockResolvedValue({ ...customWarehouse });
    mockVoucherItemRepo.count.mockResolvedValue(1);

    await expect(service.remove(20)).rejects.toThrow(ConflictException);
    expect(mockVoucherItemRepo.count).toHaveBeenCalledWith({
      where: { warehouse_code: 'KHO_TEST_01' },
    });
    expect(mockWarehouseRepo.delete).not.toHaveBeenCalled();
  });

  it('chặn xóa kho khi có lệnh sản xuất hoàn tất tại kho', async () => {
    mockWarehouseRepo.findOne.mockResolvedValue({ ...customWarehouse });
    mockProdOrderRepo.count.mockResolvedValue(1);

    await expect(service.remove(20)).rejects.toThrow(ConflictException);
    expect(mockProdOrderRepo.count).toHaveBeenCalledWith({
      where: { completed_warehouse_code: 'KHO_TEST_01' },
    });
    expect(mockWarehouseRepo.delete).not.toHaveBeenCalled();
  });

  it('hiện tại coi lỗi truy vấn ProductionOrder như 0 và vẫn cho phép xóa nếu các bảng khác trống', async () => {
    mockWarehouseRepo.findOne.mockResolvedValue({ ...customWarehouse });
    mockProdOrderRepo.count.mockRejectedValue(new Error('ProductionOrder query failed'));

    const res = await service.remove(20);

    expect(res).toEqual({ success: true, message: 'Đã xóa kho KHO_TEST_01' });
    expect(mockWarehouseRepo.delete).toHaveBeenCalledWith(20);
  });

  it('cho phép xóa kho thường chưa phát sinh dữ liệu trong transaction với khóa pessimistic_write', async () => {
    mockWarehouseRepo.findOne.mockResolvedValue({ ...customWarehouse });

    const res = await service.remove(20);

    expect(mockWarehouseRepo.findOne).toHaveBeenCalledWith({
      where: { id: 20 },
      lock: { mode: 'pessimistic_write' },
    });
    expect(mockWarehouseRepo.delete).toHaveBeenCalledWith(20);
    expect(res).toEqual({ success: true, message: 'Đã xóa kho KHO_TEST_01' });
  });

  it('DEL-SOFT: lỗi 409 mang mã CATALOG_IN_USE và gợi ý Ngừng sử dụng', async () => {
    mockWarehouseRepo.findOne.mockResolvedValue({ ...customWarehouse });
    mockHistoryRepo.count.mockResolvedValue(3);

    const err: any = await service.remove(20).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getStatus()).toBe(409);
    expect(err.getResponse()).toMatchObject({ code: 'CATALOG_IN_USE' });
    expect(err.message).toContain('Ngừng sử dụng');
    expect(mockActivityLogRepo.save).not.toHaveBeenCalled();
  });

  it('DEL-SOFT: ghi nhật ký người xoá kèm lý do khi xoá kho chưa phát sinh', async () => {
    mockWarehouseRepo.findOne.mockResolvedValue({ ...customWarehouse });

    await service.remove(20, { id: 7, username: 'user.test01', full_name: 'Người dùng Test 01' }, 'Tạo nhầm');

    expect(mockActivityLogRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 7,
        username: 'user.test01',
        action: 'DELETE',
        entity_id: '20',
        description: expect.stringContaining('Lý do: Tạo nhầm'),
      }),
    );
  });

  it.each([
    ['PurchaseReturn', { warehouse_code: 'KHO_TEST_01' }],
    ['PurchaseReturnItem', { warehouse_code: 'KHO_TEST_01' }],
    ['SalesReturn', { target_warehouse_code: 'KHO_TEST_01' }],
    ['SalesReturnItem', { target_warehouse_code: 'KHO_TEST_01' }],
    ['SalesReturnStockLine', { target_warehouse_code: 'KHO_TEST_01' }],
    ['SalesIssueAllocation', { warehouse_code: 'KHO_TEST_01' }],
  ])('DEL-SOFT: chặn xoá kho khi %s tham chiếu mã kho', async (entity, where) => {
    mockWarehouseRepo.findOne.mockResolvedValue({ ...customWarehouse });
    docRepos[entity].count.mockResolvedValue(1);

    const err: any = await service.remove(20).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ code: 'CATALOG_IN_USE' });
    expect(docRepos[entity].count).toHaveBeenCalledWith({ where });
    expect(mockWarehouseRepo.delete).not.toHaveBeenCalled();
    expect(mockActivityLogRepo.save).not.toHaveBeenCalled();
  });

  it('DEL-SOFT: module trả hàng không bật (entity chưa đăng ký) thì bỏ qua và vẫn xoá được', async () => {
    mockWarehouseRepo.findOne.mockResolvedValue({ ...customWarehouse });
    delete (docRepos as any).SalesReturn;
    delete (docRepos as any).PurchaseReturn;

    const res = await service.remove(20);
    expect(res).toEqual({ success: true, message: 'Đã xóa kho KHO_TEST_01' });
  });

  it.skip('BUG: phải báo lỗi thay vì coi như bằng 0 khi truy vấn kiểm tra lệnh sản xuất gặp lỗi', () => {});

  it.skip('BUG: phải ghi nhận audit log gắn actor khi xóa kho', () => {});
});
