import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { WarehousesService } from '../warehouses.service';
import { WarehouseType } from '../entities/warehouse.entity';

describe('WarehousesService (INV-001)', () => {
  let service: WarehousesService;
  let mockWarehouseRepo: any;
  let mockStockRepo: any;
  let mockHistoryRepo: any;
  let mockVoucherRepo: any;

  beforeEach(() => {
    const txVoucherItemRepo = { count: jest.fn().mockResolvedValue(0) };
    const txProdOrderRepo = { count: jest.fn().mockResolvedValue(0) };
    const activityLogRepo = { create: jest.fn((x: any) => x), save: jest.fn(async (x: any) => x) };

    const txManager: any = {
      getRepository: jest.fn((entity: any) => {
        const name = entity?.name || entity;
        if (name === 'Warehouse') return mockWarehouseRepo;
        if (name === 'InventoryStock') return mockStockRepo;
        if (name === 'StockHistory') return mockHistoryRepo;
        if (name === 'InventoryVoucher') return mockVoucherRepo;
        if (name === 'InventoryVoucherItem') return txVoucherItemRepo;
        if (name === 'ProductionOrder') return txProdOrderRepo;
        if (name === 'ActivityLog') return activityLogRepo;
        // Entity của module khác (trả hàng, phân bổ xuất bán) chưa đăng ký trong mock
        throw Object.assign(new Error(`No metadata for "${name}" was found.`), { name: 'EntityMetadataNotFoundError' });
      }),
    };

    mockWarehouseRepo = {
      findOne: jest.fn(),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => ({ id: d.id ?? 10, ...d })),
      delete: jest.fn(async () => ({ affected: 1 })),
      createQueryBuilder: jest.fn(),
      manager: {
        transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(txManager)),
        getRepository: txManager.getRepository,
      },
    };
    mockStockRepo = { count: jest.fn().mockResolvedValue(0) };
    mockHistoryRepo = { count: jest.fn().mockResolvedValue(0) };
    mockVoucherRepo = { count: jest.fn().mockResolvedValue(0) };

    service = new WarehousesService(
      mockWarehouseRepo,
      mockStockRepo,
      mockHistoryRepo,
      mockVoucherRepo,
    );
    (service as any)._txVoucherItemRepo = txVoucherItemRepo;
    (service as any)._txProdOrderRepo = txProdOrderRepo;
    (service as any)._activityLogRepo = activityLogRepo;
  });

  describe('create', () => {
    it('creates custom warehouse with uppercase code and forces is_system = false', async () => {
      mockWarehouseRepo.findOne.mockResolvedValue(null);

      const created = await service.create(
        {
          code: 'kho_phu_01',
          name: 'Kho Phụ Kiện 01',
          type: WarehouseType.GENERAL,
          allowed_types: ['MATERIAL'],
        },
        'tester',
      );

      expect(created.code).toBe('KHO_PHU_01');
      expect(created.is_system).toBe(false);
      expect(created.is_active).toBe(true);
      expect(created.allowed_types).toEqual(['MATERIAL']);
      expect(created.created_by).toBe('tester');
    });

    it('rejects duplicate warehouse code with ConflictException', async () => {
      mockWarehouseRepo.findOne.mockResolvedValue({ id: 1, code: 'KHO_TP' });

      await expect(
        service.create({ code: 'KHO_TP', name: 'Trùng mã' }),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects invalid warehouse code format', async () => {
      await expect(
        service.create({ code: 'kho khong hop le!', name: 'Bad' }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('system warehouse protection (Q3)', () => {
    const systemWh = {
      id: 1,
      code: 'KHO_TP',
      name: 'Kho Thành Phẩm',
      type: WarehouseType.FINISHED_GOODS,
      allowed_types: ['PRODUCT'],
      is_system: true,
      is_active: true,
    };

    beforeEach(() => {
      mockWarehouseRepo.findOne.mockResolvedValue({ ...systemWh });
    });

    it('blocks changing code on system warehouse (immutable)', async () => {
      await expect(
        service.update(1, { code: 'KHO_TP_NEW' }, 'admin'),
      ).rejects.toThrow(BadRequestException);
      expect(mockWarehouseRepo.save).not.toHaveBeenCalled();
    });

    it('blocks deactivating system warehouse (is_active: false)', async () => {
      await expect(
        service.update(1, { is_active: false }, 'admin'),
      ).rejects.toThrow(BadRequestException);
      expect(mockWarehouseRepo.save).not.toHaveBeenCalled();
    });

    it('blocks unsetting is_system flag or changing type on system warehouse', async () => {
      await expect(
        service.update(1, { is_system: false }, 'admin'),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.update(1, { type: WarehouseType.GENERAL }, 'admin'),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.update(1, { allowed_types: ['MATERIAL'] }, 'admin'),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.update(1, { allowed_types: ['PRODUCT', 'MATERIAL'] }, 'admin'),
      ).rejects.toThrow(BadRequestException);
    });

    it('allows keeping identical allowed_types when updating system warehouse metadata', async () => {
      const updated = await service.update(
        1,
        { name: 'Kho Thành Phẩm Chính', allowed_types: ['PRODUCT'] },
        'admin',
      );
      expect(updated.name).toBe('Kho Thành Phẩm Chính');
      expect(updated.allowed_types).toEqual(['PRODUCT']);
    });

    it('blocks deleting system warehouse', async () => {
      await expect(service.remove(1)).rejects.toThrow(BadRequestException);
      expect(mockWarehouseRepo.delete).not.toHaveBeenCalled();
    });

    it('allows updating display name and note on system warehouse while keeping protection', async () => {
      const updated = await service.update(
        1,
        { name: 'Kho Thành Phẩm Chính', note: 'Ghi chú mới' },
        'admin',
      );
      expect(updated.name).toBe('Kho Thành Phẩm Chính');
      expect(updated.is_system).toBe(true);
      expect(updated.is_active).toBe(true);
    });
  });

  describe('custom warehouse lifecycle & assertActiveWarehouse', () => {
    const customWh = {
      id: 20,
      code: 'KHO_CUSTOM',
      name: 'Kho Phụ',
      type: WarehouseType.GENERAL,
      allowed_types: ['PRODUCT', 'MATERIAL'],
      is_system: false,
      is_active: true,
    };

    it('allows deactivating custom warehouse and blocks code change', async () => {
      mockWarehouseRepo.findOne.mockResolvedValue({ ...customWh });
      const res = await service.update(20, { is_active: false }, 'admin');
      expect(res.is_active).toBe(false);
      expect((service as any)._activityLogRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'DEACTIVATE', module: 'INVENTORY', entity_id: '20' }),
      );

      await expect(
        service.update(20, { code: 'KHO_OTHER' }, 'admin'),
      ).rejects.toThrow(BadRequestException);
    });

    it('blocks deleting custom warehouse when stock/history/voucher/voucher_item/production_order references exist', async () => {
      mockWarehouseRepo.findOne.mockResolvedValue({ ...customWh });
      mockHistoryRepo.count.mockResolvedValue(3);

      await expect(service.remove(20)).rejects.toThrow(ConflictException);
      expect(mockWarehouseRepo.delete).not.toHaveBeenCalled();

      mockHistoryRepo.count.mockResolvedValue(0);
      (service as any)._txVoucherItemRepo.count.mockResolvedValueOnce(1);
      await expect(service.remove(20)).rejects.toThrow(ConflictException);
      expect(mockWarehouseRepo.delete).not.toHaveBeenCalled();

      (service as any)._txProdOrderRepo.count.mockResolvedValueOnce(1);
      await expect(service.remove(20)).rejects.toThrow(ConflictException);
      expect(mockWarehouseRepo.delete).not.toHaveBeenCalled();
    });

    it('deletes unused custom warehouse cleanly inside transaction with pessimistic_write lock', async () => {
      mockWarehouseRepo.findOne.mockResolvedValue({ ...customWh });
      const res = await service.remove(20);
      expect(res.success).toBe(true);
      expect(mockWarehouseRepo.findOne).toHaveBeenCalledWith({
        where: { id: 20 },
        lock: { mode: 'pessimistic_write' },
      });
      expect(mockWarehouseRepo.delete).toHaveBeenCalledWith(20);
    });

    it('throws NotFoundException when warehouse ID does not exist', async () => {
      mockWarehouseRepo.findOne.mockResolvedValue(null);
      await expect(service.findOne(999)).rejects.toThrow(NotFoundException);
    });

    it('assertActiveWarehouse rejects missing or inactive warehouses', async () => {
      mockWarehouseRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.assertActiveWarehouse('UNKNOWN')).rejects.toThrow(
        BadRequestException,
      );

      mockWarehouseRepo.findOne.mockResolvedValueOnce({
        ...customWh,
        is_active: false,
      });
      await expect(service.assertActiveWarehouse('KHO_CUSTOM')).rejects.toThrow(
        BadRequestException,
      );

      mockWarehouseRepo.findOne.mockResolvedValueOnce({ ...customWh, is_active: true });
      const ok = await service.assertActiveWarehouse('KHO_CUSTOM');
      expect(ok.code).toBe('KHO_CUSTOM');
    });
  });
});
