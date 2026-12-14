import { BadRequestException, NotFoundException } from '@nestjs/common';
import { WarehouseType } from '../entities/warehouse.entity';
import { WarehousesService } from '../warehouses.service';

describe('WarehousesService (cov19 rejection & query cases)', () => {
  let service: WarehousesService;
  let mockWarehouseRepo: any;
  let mockQb: any;

  beforeEach(() => {
    mockQb = {
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    mockWarehouseRepo = {
      findOne: jest.fn(),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => ({ id: d.id ?? 1, ...d })),
      delete: jest.fn(),
      createQueryBuilder: jest.fn(() => mockQb),
      manager: {
        transaction: jest.fn(),
        getRepository: jest.fn(() => ({ create: jest.fn((x: any) => x), save: jest.fn(async (x: any) => x) })),
      },
    };

    service = new WarehousesService(
      mockWarehouseRepo,
      { count: jest.fn() } as any,
      { count: jest.fn() } as any,
      { count: jest.fn() } as any,
    );
  });

  describe('list', () => {
    it('queries with default ordering when no filters passed', async () => {
      const rows = [{ id: 1, code: 'KHO_TP', name: 'Kho Test 01' }];
      mockQb.getMany.mockResolvedValueOnce(rows);

      const res = await service.list();
      expect(res).toEqual(rows);
      expect(mockQb.andWhere).not.toHaveBeenCalled();
      expect(mockQb.orderBy).toHaveBeenCalledWith('w.is_system', 'DESC');
      expect(mockQb.addOrderBy).toHaveBeenCalledWith('w.sort_order', 'ASC');
      expect(mockQb.addOrderBy).toHaveBeenCalledWith('w.name', 'ASC');
    });

    it('applies activeOnly, includeSample=false, and trimmed search q', async () => {
      await service.list({
        activeOnly: true,
        includeSample: false,
        q: '  KHO_01  ',
      });

      expect(mockQb.andWhere).toHaveBeenCalledWith('w.is_active = :active', {
        active: true,
      });
      expect(mockQb.andWhere).toHaveBeenCalledWith('w.type != :sampleType', {
        sampleType: WarehouseType.SAMPLE,
      });
      expect(mockQb.andWhere).toHaveBeenCalledWith(
        '(w.code ILIKE :q OR w.name ILIKE :q)',
        { q: '%KHO_01%' },
      );
    });

    it('ignores blank search string q', async () => {
      await service.list({ q: '   ' });
      expect(mockQb.andWhere).not.toHaveBeenCalled();
    });
  });

  describe('findOne & assertActiveWarehouse', () => {
    it('throws NotFoundException when warehouse id is missing', async () => {
      mockWarehouseRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.findOne(999)).rejects.toThrow(NotFoundException);
    });

    it('throws BadRequestException when warehouse code is blank or non-string', async () => {
      await expect(service.assertActiveWarehouse('')).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.assertActiveWarehouse('   ')).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.assertActiveWarehouse(null as any)).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('create validation edges', () => {
    it('defaults allowed_types to PRODUCT and MATERIAL when omitted or empty', async () => {
      mockWarehouseRepo.findOne.mockResolvedValue(null);
      const created = await service.create({
        code: 'KHO_TEST_01',
        name: 'Kho Test 01',
        allowed_types: [],
      });
      expect(created.allowed_types).toEqual(['PRODUCT', 'MATERIAL']);
      expect(created.type).toBe(WarehouseType.GENERAL);
    });

    it('rejects empty warehouse name', async () => {
      await expect(
        service.create({ code: 'KHO_TEST_01', name: '   ' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects invalid warehouse type', async () => {
      mockWarehouseRepo.findOne.mockResolvedValueOnce(null);
      await expect(
        service.create({
          code: 'KHO_TEST_01',
          name: 'Kho Test 01',
          type: 'INVALID_TYPE',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects invalid allowed_types list', async () => {
      mockWarehouseRepo.findOne.mockResolvedValueOnce(null);
      await expect(
        service.create({
          code: 'KHO_TEST_01',
          name: 'Kho Test 01',
          allowed_types: ['OTHER' as any],
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('update non-system fields & validations', () => {
    const customWh = {
      id: 2,
      code: 'KHO_TEST_02',
      name: 'Kho Test 02',
      type: WarehouseType.GENERAL,
      allowed_types: ['PRODUCT', 'MATERIAL'],
      color: 'geekblue',
      is_system: false,
      is_active: true,
      sort_order: 100,
      note: null,
    };

    it('rejects empty name on update', async () => {
      mockWarehouseRepo.findOne.mockResolvedValueOnce({ ...customWh });
      await expect(
        service.update(2, { name: '   ' }, 'tester'),
      ).rejects.toThrow(BadRequestException);
    });

    it('updates type, allowed_types, color (including null), sort_order, and note on custom warehouse', async () => {
      mockWarehouseRepo.findOne.mockResolvedValueOnce({ ...customWh });

      const updated = await service.update(
        2,
        {
          name: '  Kho Test 02 Moi  ',
          type: WarehouseType.RAW_MATERIAL,
          allowed_types: ['MATERIAL'],
          color: '  green  ',
          is_active: false,
          sort_order: 25,
          note: '  Ghi chu test  ',
        },
        'tester',
      );

      expect(updated.name).toBe('Kho Test 02 Moi');
      expect(updated.type).toBe(WarehouseType.RAW_MATERIAL);
      expect(updated.allowed_types).toEqual(['MATERIAL']);
      expect(updated.color).toBe('green');
      expect(updated.is_active).toBe(false);
      expect(updated.sort_order).toBe(25);
      expect(updated.note).toBe('Ghi chu test');
      expect(updated.updated_by).toBe('tester');

      mockWarehouseRepo.findOne.mockResolvedValueOnce({ ...customWh });
      const cleared = await service.update(
        2,
        { color: '', note: '', sort_order: Number.NaN },
        'tester',
      );
      expect(cleared.color).toBeNull();
      expect(cleared.note).toBeNull();
      expect(cleared.sort_order).toBe(100);
    });
  });
});
