import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { CategoriesService } from '../categories.service';
import { Category } from '../category.entity';
import { ProductsService } from '../../products/products.service';

describe('CategoriesService (Unit Tests / TEST-COV6)', () => {
  let module: TestingModule;
  let service: CategoriesService;
  let mockRepo: any;
  let mockProductsService: any;

  beforeEach(async () => {
    mockRepo = {
      find: jest.fn(),
      findOne: jest.fn(),
      save: jest.fn(async (data) => ({ id: 1, ...data })),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    mockProductsService = {
      updatePricesByCategory: jest.fn().mockResolvedValue(undefined),
      updateSizesByCategory: jest.fn().mockResolvedValue(0),
    };

    module = await Test.createTestingModule({
      providers: [
        CategoriesService,
        { provide: getRepositoryToken(Category), useValue: mockRepo },
        { provide: ProductsService, useValue: mockProductsService },
      ],
    }).compile();

    service = module.get<CategoriesService>(CategoriesService);
  });

  afterEach(async () => {
    await module.close();
  });

  describe('findAll & findOne', () => {
    it('returns categories ordered by id ASC', async () => {
      const items = [{ id: 1, code: 'CAT01', name: 'Áo sơ mi' }];
      mockRepo.find.mockResolvedValue(items);

      const res = await service.findAll();

      expect(mockRepo.find).toHaveBeenCalledWith({ order: { id: 'ASC' } });
      expect(res).toEqual(items);
    });

    it('returns category by id or null when missing', async () => {
      mockRepo.findOne.mockResolvedValueOnce({ id: 2, code: 'CAT02' }).mockResolvedValueOnce(null);

      await expect(service.findOne(2)).resolves.toEqual({ id: 2, code: 'CAT02' });
      await expect(service.findOne(999)).resolves.toBeNull();
    });
  });

  describe('create', () => {
    it('creates a category when code is unique', async () => {
      mockRepo.findOne.mockResolvedValue(null);
      const payload = { code: 'CAT_TEST_01', name: 'Danh mục Test 01', profit_margin: 25 };

      const res = await service.create(payload);

      expect(mockRepo.findOne).toHaveBeenCalledWith({ where: { code: 'CAT_TEST_01' } });
      expect(mockRepo.save).toHaveBeenCalledWith(payload);
      expect(res).toEqual({ id: 1, ...payload });
    });

    it('throws BadRequestException when category code already exists', async () => {
      mockRepo.findOne.mockResolvedValue({ id: 10, code: 'CAT_DUP' });

      await expect(service.create({ code: 'CAT_DUP', name: 'Trùng mã' })).rejects.toThrow(
        new BadRequestException('Mã danh mục đã tồn tại'),
      );
      expect(mockRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('throws NotFoundException when category does not exist', async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(service.update(404, { name: 'Không tồn tại' })).rejects.toThrow(
        new NotFoundException('Danh mục không tồn tại'),
      );
      expect(mockRepo.update).not.toHaveBeenCalled();
    });

    it('updates without recalculating product prices when profit_margin is unchanged', async () => {
      const existing = { id: 5, code: 'CAT05', name: 'Cũ', profit_margin: '20', size: 'L' };
      const updated = { ...existing, name: 'Mới' };
      mockRepo.findOne.mockResolvedValueOnce(existing).mockResolvedValueOnce(updated);

      const res = await service.update(5, { name: 'Mới', profit_margin: 20, size: 'XL' });

      expect(mockRepo.update).toHaveBeenCalledWith(5, { name: 'Mới', profit_margin: 20, size: 'XL' });
      expect(mockProductsService.updatePricesByCategory).not.toHaveBeenCalled();
      expect(mockProductsService.updateSizesByCategory).not.toHaveBeenCalled();
      expect(res).toEqual(updated);
    });

    it('propagates new profit_margin (including 0) to products when margin changes', async () => {
      const existing = { id: 6, code: 'CAT06', profit_margin: 15, size: 'M' };
      const updated = { ...existing, profit_margin: 0 };
      mockRepo.findOne.mockResolvedValueOnce(existing).mockResolvedValueOnce(updated);

      const res = await service.update(6, { profit_margin: 0 });

      expect(mockProductsService.updatePricesByCategory).toHaveBeenCalledWith(6, 0);
      expect(res).toEqual(updated);
    });
  });

  describe('syncSize', () => {
    it('throws NotFoundException when category is missing', async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(service.syncSize(404)).rejects.toThrow(
        new NotFoundException('Danh mục không tồn tại'),
      );
    });

    it('throws BadRequestException when category size is not configured', async () => {
      mockRepo.findOne.mockResolvedValue({ id: 7, code: 'CAT07', size: '' });

      await expect(service.syncSize(7)).rejects.toThrow(
        new BadRequestException('Danh mục này chưa được cấu hình kích thước'),
      );
      expect(mockProductsService.updateSizesByCategory).not.toHaveBeenCalled();
    });

    it('syncs size to products and handles zero updated products', async () => {
      mockRepo.findOne.mockResolvedValue({ id: 8, code: 'CAT08', size: 'S-M-L' });
      mockProductsService.updateSizesByCategory.mockResolvedValueOnce(4).mockResolvedValueOnce(0);

      const res1 = await service.syncSize(8);
      expect(mockProductsService.updateSizesByCategory).toHaveBeenCalledWith(8, 'S-M-L');
      expect(res1).toEqual({ message: 'Đã đồng bộ kích thước cho 4 sản phẩm trống' });

      const res2 = await service.syncSize(8);
      expect(res2).toEqual({ message: 'Đã đồng bộ kích thước cho 0 sản phẩm trống' });
    });
  });

  describe('remove (DEL-SOFT)', () => {
    let productRepo: any;
    let activityLogRepo: any;

    beforeEach(() => {
      productRepo = { count: jest.fn().mockResolvedValue(0) };
      activityLogRepo = { create: jest.fn((x: any) => x), save: jest.fn(async (x: any) => x) };
      const txRepo = mockRepo;
      const tx: any = {
        getRepository: jest.fn((entity: any) => {
          const name = entity?.name || entity;
          if (name === 'Category') return txRepo;
          if (name === 'Product') return productRepo;
          if (name === 'ActivityLog') return activityLogRepo;
          throw new Error(`Unexpected repo ${name}`);
        }),
      };
      mockRepo.target = Category;
      mockRepo.manager = { transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(tx)) };
    });

    it('xoá danh mục chưa có sản phẩm và ghi nhật ký người xoá', async () => {
      mockRepo.findOne.mockResolvedValue({ id: 12, code: 'CAT_TEST_12', name: 'Danh mục Test 12' });

      const res = await service.remove(12, { id: 7, username: 'user.test01', full_name: 'Người dùng Test 01' }, 'Tạo nhầm');

      expect(productRepo.count).toHaveBeenCalledWith({ where: { category_id: 12 } });
      expect(mockRepo.delete).toHaveBeenCalledWith(12);
      expect(res).toEqual({ deleted: true, id: 12 });
      expect(activityLogRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: 7,
          action: 'DELETE',
          module: 'PRODUCT',
          entity_id: '12',
          description: expect.stringContaining('Lý do: Tạo nhầm'),
        }),
      );
    });

    it('chặn xoá (409) khi còn sản phẩm thuộc danh mục, không xoá và không ghi nhật ký', async () => {
      mockRepo.findOne.mockResolvedValue({ id: 13, code: 'CAT_TEST_13', name: 'Danh mục Test 13' });
      productRepo.count.mockResolvedValue(3);

      const err: any = await service.remove(13).catch((e) => e);

      expect(err).toBeInstanceOf(ConflictException);
      expect(err.getResponse()).toMatchObject({ code: 'CATALOG_IN_USE' });
      expect(err.message).toContain('sản phẩm');
      expect(mockRepo.delete).not.toHaveBeenCalled();
      expect(activityLogRepo.save).not.toHaveBeenCalled();
    });

    it('ném NotFoundException khi danh mục không tồn tại', async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(service.remove(404)).rejects.toThrow(NotFoundException);
      expect(mockRepo.delete).not.toHaveBeenCalled();
    });
  });
});
