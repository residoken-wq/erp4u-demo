import { MaterialsService } from '../materials.service';

describe('MaterialsService', () => {
  let service: MaterialsService;
  let mockMaterialRepo: any;

  beforeEach(() => {
    mockMaterialRepo = {
      exists: jest.fn(),
      find: jest.fn(),
      findOne: jest.fn(),
      save: jest.fn(async (data) => ({ id: 1, ...data })),
      update: jest.fn(async () => ({ affected: 1 })),
      delete: jest.fn(async () => ({ affected: 1 })),
    };

    service = new MaterialsService(mockMaterialRepo);
  });

  describe('hasMaterials & findAll & findOneByCode', () => {
    it('returns boolean from hasMaterials()', async () => {
      mockMaterialRepo.exists.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

      expect(await service.hasMaterials()).toBe(false);
      expect(await service.hasMaterials()).toBe(true);
      expect(mockMaterialRepo.exists).toHaveBeenCalledTimes(2);
    });

    it('lists materials ordered by id DESC', async () => {
      const items = [
        { id: 2, code: 'NPL-02', name: 'Chỉ may Test', unit: 'Cuộn', purchase_unit: 'Thùng', conversion_factor: 24 },
        { id: 1, code: 'NPL-01', name: 'Vải cotton Test', unit: 'Mét', purchase_unit: 'Cây', conversion_factor: 50 },
      ];
      mockMaterialRepo.find.mockResolvedValue(items);

      const res = await service.findAll();

      expect(mockMaterialRepo.find).toHaveBeenCalledWith({ order: { id: 'DESC' } });
      expect(res).toEqual(items);
    });

    it('finds material by code and returns null when code does not exist', async () => {
      const material = { id: 1, code: 'NPL-01', unit: 'Mét', conversion_factor: 1 };
      mockMaterialRepo.findOne.mockResolvedValueOnce(material).mockResolvedValueOnce(null);

      expect(await service.findOneByCode('NPL-01')).toEqual(material);
      expect(await service.findOneByCode('MISSING')).toBeNull();
      expect(mockMaterialRepo.findOne).toHaveBeenNthCalledWith(1, { where: { code: 'NPL-01' } });
      expect(mockMaterialRepo.findOne).toHaveBeenNthCalledWith(2, { where: { code: 'MISSING' } });
    });
  });

  describe('create, update, remove, and updatePriceAndStock', () => {
    it('creates a material with unit, purchase_unit, conversion_factor, and zero initial stock', async () => {
      const payload = {
        code: 'NPL-TEST-01',
        name: 'Vải Test 01',
        unit: 'Mét',
        purchase_unit: 'Cuộn',
        conversion_factor: 100,
        cost_per_unit: 0,
        quantity_in_stock: 0,
      };

      const saved = await service.create(payload);

      expect(mockMaterialRepo.save).toHaveBeenCalledWith(payload);
      expect(saved).toMatchObject({ id: 1, ...payload });
    });

    it('updates a material and returns the updated entity (or null if missing)', async () => {
      const updated = { id: 5, code: 'NPL-05', unit: 'Kg', conversion_factor: 1, cost_per_unit: 45000 };
      mockMaterialRepo.findOne.mockResolvedValueOnce(updated).mockResolvedValueOnce(null);

      expect(await service.update(5, { cost_per_unit: 45000 })).toEqual(updated);
      expect(mockMaterialRepo.update).toHaveBeenCalledWith(5, { cost_per_unit: 45000 });
      expect(mockMaterialRepo.findOne).toHaveBeenCalledWith({ where: { id: 5 } });

      expect(await service.update(999, { name: 'Missing' })).toBeNull();
    });

    it('removes a material by id', async () => {
      const res = await service.remove(5);

      expect(mockMaterialRepo.delete).toHaveBeenCalledWith(5);
      expect(res).toEqual({ affected: 1 });
    });

    it('updates cost_per_unit via updatePriceAndStock including zero boundary', async () => {
      await service.updatePriceAndStock(10, 32500);
      expect(mockMaterialRepo.update).toHaveBeenNthCalledWith(1, 10, { cost_per_unit: 32500 });

      await service.updatePriceAndStock(10, 0);
      expect(mockMaterialRepo.update).toHaveBeenNthCalledWith(2, 10, { cost_per_unit: 0 });
    });
  });
});
