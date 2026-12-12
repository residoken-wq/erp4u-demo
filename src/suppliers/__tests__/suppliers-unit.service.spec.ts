import { BadRequestException, NotFoundException } from '@nestjs/common';
import { SuppliersService } from '../suppliers.service';

describe('SuppliersService unit tests (TEST-COV15)', () => {
  function createHarness() {
    const supplierRepo: any = {
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => ({ id: d.id ?? 1, ...d })),
      findOne: jest.fn(),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      createQueryBuilder: jest.fn(),
    };
    const supplierMaterialRepo: any = {
      findOne: jest.fn(),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => ({ id: d.id ?? 10, ...d })),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const routingRepo: any = {
      findOne: jest.fn(),
      save: jest.fn(async (d) => d),
    };
    const materialRepo: any = {
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const poRepo: any = {
      createQueryBuilder: jest.fn(),
    };

    const service = new SuppliersService(
      supplierRepo,
      supplierMaterialRepo,
      routingRepo,
      materialRepo,
      poRepo,
    );

    return {
      service,
      supplierRepo,
      supplierMaterialRepo,
      routingRepo,
      materialRepo,
      poRepo,
    };
  }

  it('create, update and remove delegate to supplierRepo', async () => {
    const { service, supplierRepo } = createHarness();
    const created = await service.create({ name: 'NCC Test 01', phone: '0900000001' });
    expect(created).toMatchObject({ id: 1, name: 'NCC Test 01' });

    supplierRepo.findOne.mockResolvedValueOnce({ id: 1, name: 'NCC Updated 01' });
    const updated = await service.update(1, { name: 'NCC Updated 01' });
    expect(supplierRepo.update).toHaveBeenCalledWith(1, { name: 'NCC Updated 01' });
    expect(updated).toEqual({ id: 1, name: 'NCC Updated 01' });

    await expect(service.remove(1)).resolves.toEqual({ deleted: true });
    expect(supplierRepo.delete).toHaveBeenCalledWith(1);
  });

  it('findOne throws NotFoundException when supplier does not exist', async () => {
    const { service, supplierRepo } = createHarness();
    supplierRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.findOne(999)).rejects.toThrow(NotFoundException);
  });

  describe('adjustDebt', () => {
    it('returns null for missing supplierId, non-finite delta, or missing supplier', async () => {
      const { service, supplierRepo } = createHarness();
      expect(await service.adjustDebt(0, 100)).toBeNull();
      expect(await service.adjustDebt(1, Number.NaN)).toBeNull();
      expect(await service.adjustDebt(1, Infinity)).toBeNull();

      supplierRepo.findOne.mockResolvedValueOnce(null);
      expect(await service.adjustDebt(999, 50)).toBeNull();
    });

    it('clamps negative debt to 0 and rounds to 2 decimals without manager', async () => {
      const { service, supplierRepo } = createHarness();
      supplierRepo.findOne.mockResolvedValueOnce({ id: 5, debt: 100.12 });
      const saved = await service.adjustDebt(5, -500);
      expect(saved.debt).toBe(0);

      supplierRepo.findOne.mockResolvedValueOnce({ id: 5, debt: 10.125 });
      const saved2 = await service.adjustDebt(5, 0.224);
      expect(saved2.debt).toBe(10.35);
    });

    it('uses pessimistic_write lock when EntityManager is provided', async () => {
      const { service } = createHarness();
      const txRepo = {
        findOne: jest.fn().mockResolvedValueOnce({ id: 7, debt: 200 }),
        save: jest.fn(async (s) => s),
      };
      const manager: any = { getRepository: jest.fn(() => txRepo) };
      const saved = await service.adjustDebt(7, 50, manager);
      expect(txRepo.findOne).toHaveBeenCalledWith({
        where: { id: 7 },
        lock: { mode: 'pessimistic_write' },
      });
      expect(saved.debt).toBe(250);
    });
  });

  describe('material and supplier prices', () => {
    it('addMaterialPrice creates new record and updates material cost when preferred', async () => {
      const { service, supplierMaterialRepo, materialRepo } = createHarness();
      supplierMaterialRepo.findOne.mockResolvedValueOnce(null);

      const res = await service.addMaterialPrice(1, {
        material_id: 2,
        price: 15000,
        valid_from: '2026-01-01',
        valid_to: '2026-12-31',
        is_preferred: true,
      });

      expect(res).toMatchObject({ price: 15000, is_preferred: true });
      expect(materialRepo.update).toHaveBeenCalledWith(2, { cost_price: 15000 });
    });

    it('addMaterialPrice updates existing record and skips material cost update if not preferred', async () => {
      const { service, supplierMaterialRepo, materialRepo } = createHarness();
      const existing = { id: 8, price: 10000, is_preferred: true };
      supplierMaterialRepo.findOne.mockResolvedValueOnce(existing);

      const res = await service.addMaterialPrice(1, {
        material_id: 2,
        price: 12000,
        is_preferred: false,
      });

      expect(res.price).toBe(12000);
      expect(res.is_preferred).toBe(false);
      expect(materialRepo.update).not.toHaveBeenCalled();
    });

    it('deleteMaterialPrice delegates to repo delete', async () => {
      const { service, supplierMaterialRepo } = createHarness();
      await service.deleteMaterialPrice(12);
      expect(supplierMaterialRepo.delete).toHaveBeenCalledWith(12);
    });

    it('addSupplierPrice validates required fields and invalid itemType', async () => {
      const { service } = createHarness();
      await expect(service.addSupplierPrice({ supplierId: 1, itemId: 2, price: 0 })).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.addSupplierPrice({ supplierId: 0, itemId: 2, price: 100 })).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        service.addSupplierPrice({ supplierId: 1, itemId: 2, itemType: 'UNKNOWN', price: 100 }),
      ).rejects.toThrow(BadRequestException);
    });

    it('addSupplierPrice delegates MATERIAL and handles PROCESS routing update or 404', async () => {
      const { service, supplierMaterialRepo, routingRepo } = createHarness();
      supplierMaterialRepo.findOne.mockResolvedValueOnce(null);
      const matRes = await service.addSupplierPrice({
        supplierId: 1,
        itemId: 3,
        itemType: 'MATERIAL',
        price: 5000,
        isPreferred: false,
      });
      expect(matRes).toMatchObject({ price: 5000 });

      routingRepo.findOne.mockResolvedValueOnce(null);
      await expect(
        service.addSupplierPrice({
          supplierId: 1,
          itemId: 4,
          itemType: 'PROCESS',
          productId: 9,
          price: 8000,
        }),
      ).rejects.toThrow(NotFoundException);

      routingRepo.findOne.mockResolvedValueOnce({ id: 22, cost: 1000 });
      const procRes = await service.addSupplierPrice({
        supplierId: 1,
        itemId: 4,
        itemType: 'PROCESS',
        price: 8500,
      });
      expect((procRes as any).cost).toBe(8500);
    });

    it('checkPrice returns default zero price', async () => {
      const { service } = createHarness();
      await expect(service.checkPrice(1, 2)).resolves.toEqual({ price: 0 });
    });
  });

  describe('getTransactions', () => {
    it('throws NotFoundException when supplier not found and returns transactions list otherwise', async () => {
      const { service, supplierRepo } = createHarness();
      supplierRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.getTransactions(99)).rejects.toThrow(NotFoundException);

      supplierRepo.findOne.mockResolvedValueOnce({ id: 1, transactions: null });
      await expect(service.getTransactions(1)).resolves.toEqual([]);

      const txs = [{ id: 10, amount: 50000 }];
      supplierRepo.findOne.mockResolvedValueOnce({ id: 1, transactions: txs });
      await expect(service.getTransactions(1)).resolves.toEqual(txs);
    });
  });
});
