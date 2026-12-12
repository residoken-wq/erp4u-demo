import { BadRequestException, NotFoundException } from '@nestjs/common';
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

    const txManager: any = {
      getRepository: jest.fn((entity: any) => {
        const name = entity?.name || entity;
        if (name === 'Warehouse') return mockWarehouseRepo;
        if (name === 'InventoryStock') return mockStockRepo;
        if (name === 'StockHistory') return mockHistoryRepo;
        if (name === 'InventoryVoucher') return mockVoucherRepo;
        if (name === 'InventoryVoucherItem') return mockVoucherItemRepo;
        if (name === 'ProductionOrder') return mockProdOrderRepo;
        throw new Error(`Unexpected repo ${name}`);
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

    await expect(service.remove(20)).rejects.toThrow(BadRequestException);
    expect(mockStockRepo.count).toHaveBeenCalledWith({ where: { warehouse_code: 'KHO_TEST_01' } });
    expect(mockWarehouseRepo.delete).not.toHaveBeenCalled();
  });

  it('chặn xóa kho khi đã phát sinh lịch sử kho', async () => {
    mockWarehouseRepo.findOne.mockResolvedValue({ ...customWarehouse });
    mockHistoryRepo.count.mockResolvedValue(2);

    await expect(service.remove(20)).rejects.toThrow(BadRequestException);
    expect(mockHistoryRepo.count).toHaveBeenCalledWith({ where: { warehouse: 'KHO_TEST_01' } });
    expect(mockWarehouseRepo.delete).not.toHaveBeenCalled();
  });

  it('chặn xóa kho khi đã phát sinh phiếu kho', async () => {
    mockWarehouseRepo.findOne.mockResolvedValue({ ...customWarehouse });
    mockVoucherRepo.count.mockResolvedValue(1);

    await expect(service.remove(20)).rejects.toThrow(BadRequestException);
    expect(mockVoucherRepo.count).toHaveBeenCalledWith({ where: { warehouse_code: 'KHO_TEST_01' } });
    expect(mockWarehouseRepo.delete).not.toHaveBeenCalled();
  });

  it('chặn xóa kho khi đã phát sinh dòng phiếu kho', async () => {
    mockWarehouseRepo.findOne.mockResolvedValue({ ...customWarehouse });
    mockVoucherItemRepo.count.mockResolvedValue(1);

    await expect(service.remove(20)).rejects.toThrow(BadRequestException);
    expect(mockVoucherItemRepo.count).toHaveBeenCalledWith({
      where: { warehouse_code: 'KHO_TEST_01' },
    });
    expect(mockWarehouseRepo.delete).not.toHaveBeenCalled();
  });

  it('chặn xóa kho khi có lệnh sản xuất hoàn tất tại kho', async () => {
    mockWarehouseRepo.findOne.mockResolvedValue({ ...customWarehouse });
    mockProdOrderRepo.count.mockResolvedValue(1);

    await expect(service.remove(20)).rejects.toThrow(BadRequestException);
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

  it.skip('BUG: phải báo lỗi thay vì coi như bằng 0 khi truy vấn kiểm tra lệnh sản xuất gặp lỗi', () => {});

  it.skip('BUG: phải ghi nhận audit log gắn actor khi xóa kho', () => {});
});
