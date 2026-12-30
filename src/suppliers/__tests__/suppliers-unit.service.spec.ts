import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { SuppliersService } from '../suppliers.service';
import { ProductRouting } from '../../products/product-routing.entity';
import { Product } from '../../products/product.entity';
import { Supplier } from '../supplier.entity';

describe('SuppliersService unit tests (TEST-COV15)', () => {
  function createHarness(options?: { hasProductUpdate?: boolean }) {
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
      find: jest.fn(),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => ({ id: d.id ?? 100, ...d })),
    };
    const materialRepo: any = {
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const poRepo: any = {
      getSupplierPurchaseBalances: jest.fn().mockResolvedValue([]),
      createQueryBuilder: jest.fn(),
    };
    const processRepo: any = {
      findOne: jest.fn(),
    };
    const productRepo: any = {
      findOne: jest.fn(),
    };
    const permCacheService: any = {
      hasAny: jest.fn().mockResolvedValue(options?.hasProductUpdate ?? true),
    };

    const txManager: any = {
      getRepository: jest.fn((entity: any) => {
        if (entity === ProductRouting || entity === 'ProductRouting') return routingRepo;
        if (entity === Product || entity === 'Product') return productRepo;
        if (entity === 'Process') return processRepo;
        if (entity === Supplier || entity === 'Supplier') return supplierRepo;
        return null;
      }),
    };
    routingRepo.manager = {
      transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(txManager)),
    };

    const service = new SuppliersService(
      supplierRepo,
      supplierMaterialRepo,
      routingRepo,
      materialRepo,
      poRepo,
      undefined,
      productRepo,
      permCacheService,
    );

    return {
      service,
      supplierRepo,
      supplierMaterialRepo,
      routingRepo,
      materialRepo,
      poRepo,
      processRepo,
      productRepo,
      permCacheService,
      txManager,
    };
  }

  it('create and update delegate to supplierRepo', async () => {
    const { service, supplierRepo } = createHarness();
    const created = await service.create({ code: 'NCC01', name: 'NCC Test 01', phone: '0900000001' });
    expect(created).toMatchObject({ id: 1, code: 'NCC01', name: 'NCC Test 01' });

    supplierRepo.findOne.mockResolvedValueOnce({ id: 1, name: 'NCC Updated 01' });
    const updated = await service.update(1, { name: 'NCC Updated 01' });
    expect(supplierRepo.update).toHaveBeenCalledWith(1, { name: 'NCC Updated 01' });
    expect(updated).toEqual({ id: 1, name: 'NCC Updated 01', debt: 0 });

    // remove: xem suppliers-delete.spec.ts (DEL-SOFT)
  });

  it('update ignores debt and credit balance sent back by the edit form', async () => {
    const { service, supplierRepo } = createHarness();
    supplierRepo.findOne.mockResolvedValue({ id: 1, name: 'NCC Test 01', debt: 5 });
    await service.update(1, { phone: '0900000002', debt: 1250.5, credit_balance: 99 });
    expect(supplierRepo.update).toHaveBeenLastCalledWith(1, { phone: '0900000002' });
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

    it('addSupplierPrice validates required fields, productId for PROCESS, and invalid itemType', async () => {
      const { service } = createHarness();
      await expect(service.addSupplierPrice({ supplierId: 1, itemId: 2, price: 0 })).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.addSupplierPrice({ supplierId: 0, itemId: 2, price: 100 })).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        service.addSupplierPrice({ supplierId: 1, itemId: 2, itemType: 'PROCESS', price: 100 }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.addSupplierPrice({ supplierId: 1, itemId: 2, itemType: 'UNKNOWN', price: 100 }),
      ).rejects.toThrow(BadRequestException);
    });

    it('addSupplierPrice delegates MATERIAL without touching PROCESS routing logic', async () => {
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
      expect(routingRepo.find).not.toHaveBeenCalled();
    });

    describe('addSupplierPrice PROCESS routing branches', () => {
      const adminUser = { id: 1, groupId: 1 };
      const product = { id: 12, sku: 'SP-012', name: 'Áo thun Demo' };
      const process = { id: 1, code: 'P_MAY', name: 'May vắt sổ' };
      const supplier = { id: 12, name: 'Xưởng May Demo 01' };

      function setupBaseEntities(h: ReturnType<typeof createHarness>) {
        h.productRepo.findOne.mockResolvedValue(product);
        h.processRepo.findOne.mockResolvedValue(process);
        h.supplierRepo.findOne.mockResolvedValue(supplier);
      }

      it('applies the requested price to the concurrent insert after a routing unique violation (same supplier)', async () => {
        const h = createHarness({ hasProductUpdate: true });
        setupBaseEntities(h);
        const existing = { id: 34, product_id: 12, process_id: 1, supplier_id: 12, cost: 1 };
        h.routingRepo.find.mockResolvedValue([]);
        h.routingRepo.save.mockRejectedValueOnce({
          driverError: { code: '23505', constraint: 'UQ_product_routings_product_process' },
        });
        h.routingRepo.findOne.mockResolvedValueOnce(existing);

        await expect(h.service.addSupplierPrice({
          supplierId: 12, itemId: 1, itemType: 'PROCESS', productId: 12, price: 25000, confirmRouting: true,
        }, adminUser)).resolves.toMatchObject({ id: 34, cost: 25000 });
        expect(h.routingRepo.findOne).toHaveBeenCalledWith({ where: { product_id: 12, process_id: 1 } });
        expect(h.routingRepo.save).toHaveBeenCalledTimes(2);
      });

      it('returns 409 when the concurrent insert belongs to another supplier', async () => {
        const h = createHarness({ hasProductUpdate: true });
        setupBaseEntities(h);
        h.routingRepo.find.mockResolvedValue([]);
        h.routingRepo.save.mockRejectedValueOnce({
          driverError: { code: '23505', constraint: 'UQ_product_routings_product_process' },
        });
        h.routingRepo.findOne.mockResolvedValueOnce({ id: 34, product_id: 12, process_id: 1, supplier_id: 99 });

        await expect(h.service.addSupplierPrice({
          supplierId: 12, itemId: 1, itemType: 'PROCESS', productId: 12, price: 25000, confirmRouting: true,
        }, adminUser)).rejects.toMatchObject({ status: 409 });
        expect(h.routingRepo.save).toHaveBeenCalledTimes(1);
      });

      it('branch 1: updates cost when (supplier, product, process) routing already exists', async () => {
        const h = createHarness();
        setupBaseEntities(h);
        const existing = { id: 22, product_id: 12, process_id: 1, supplier_id: 12, cost: 1000 };
        h.routingRepo.find.mockResolvedValueOnce([existing]);

        const res = await h.service.addSupplierPrice({
          supplierId: 12,
          itemId: 1,
          itemType: 'PROCESS',
          productId: 12,
          price: 25000,
        });

        expect(h.routingRepo.manager.transaction).toHaveBeenCalled();
        expect(h.routingRepo.find).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { product_id: 12, process_id: 1 },
          }),
        );
        expect(res).toMatchObject({ id: 22, cost: 25000 });
        expect(h.permCacheService.hasAny).not.toHaveBeenCalled();
      });

      it('branch 2: returns 409 ROUTING_STEP_UNASSIGNED without confirmRouting, and assigns supplier + cost when confirmed with PRODUCT:update', async () => {
        const h = createHarness({ hasProductUpdate: true });
        setupBaseEntities(h);
        const unassigned = {
          id: 33,
          product_id: 12,
          process_id: 1,
          supplier_id: null,
          supplier: null,
          step_name: 'May vắt sổ',
          cost: 0,
          step_order: 2,
          is_required: false,
        };
        h.routingRepo.find.mockResolvedValueOnce([unassigned]);

        const err: any = await h.service
          .addSupplierPrice(
            { supplierId: 12, itemId: 1, itemType: 'PROCESS', productId: 12, price: 25000 },
            adminUser,
          )
          .catch((e) => e);
        expect(err).toBeInstanceOf(ConflictException);
        expect(err.getStatus()).toBe(409);
        expect(err.getResponse()).toMatchObject({
          code: 'ROUTING_STEP_UNASSIGNED',
          productName: 'Áo thun Demo',
          processName: 'May vắt sổ',
        });
        expect(h.routingRepo.find).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { product_id: 12, process_id: 1 },
          }),
        );
        expect(h.routingRepo.save).not.toHaveBeenCalled();

        h.routingRepo.find.mockResolvedValueOnce([{ ...unassigned }]);
        const saved = await h.service.addSupplierPrice(
          {
            supplierId: 12,
            itemId: 1,
            itemType: 'PROCESS',
            productId: 12,
            price: 25000,
            confirmRouting: true,
          },
          adminUser,
        );
        expect(h.permCacheService.hasAny).toHaveBeenCalledWith(1, [{ module: 'PRODUCT', action: 'update' }]);
        expect(saved).toMatchObject({
          id: 33,
          supplier_id: 12,
          cost: 25000,
          step_order: 2,
          is_required: false,
        });
      });

      it('branch 2: returns 403 ForbiddenException before 409 when lacking PRODUCT:update or when user is undefined', async () => {
        const hNoPerm = createHarness({ hasProductUpdate: false });
        setupBaseEntities(hNoPerm);
        hNoPerm.routingRepo.find.mockResolvedValue([
          { id: 33, product_id: 12, process_id: 1, supplier_id: null, supplier: null },
        ]);

        const errNoPerm: any = await hNoPerm.service
          .addSupplierPrice(
            {
              supplierId: 12,
              itemId: 1,
              itemType: 'PROCESS',
              productId: 12,
              price: 25000,
            },
            { id: 2, groupId: 5 },
          )
          .catch((e) => e);
        expect(errNoPerm).toBeInstanceOf(ForbiddenException);
        expect(errNoPerm.getStatus()).toBe(403);
        expect(errNoPerm.message).toContain('chưa gắn xưởng');
        expect(errNoPerm.message).toContain('Sản phẩm → Quy trình');

        await expect(
          hNoPerm.service.addSupplierPrice(
            {
              supplierId: 12,
              itemId: 1,
              itemType: 'PROCESS',
              productId: 12,
              price: 25000,
              confirmRouting: true,
            },
            { id: 2, groupId: 5 },
          ),
        ).rejects.toThrow(ForbiddenException);

        const hNoUser = createHarness({ hasProductUpdate: true });
        setupBaseEntities(hNoUser);
        hNoUser.routingRepo.find.mockResolvedValue([
          { id: 33, product_id: 12, process_id: 1, supplier_id: null, supplier: null },
        ]);
        await expect(
          hNoUser.service.addSupplierPrice({
            supplierId: 12,
            itemId: 1,
            itemType: 'PROCESS',
            productId: 12,
            price: 25000,
          }),
        ).rejects.toThrow(ForbiddenException);

        expect(hNoPerm.routingRepo.save).not.toHaveBeenCalled();
        expect(hNoUser.routingRepo.save).not.toHaveBeenCalled();
      });

      it('branch 3: returns 409 ROUTING_STEP_MISSING with stepOrder without confirmRouting, and creates step_order=max+1, is_required=true when confirmed', async () => {
        const h = createHarness({ hasProductUpdate: true });
        setupBaseEntities(h);
        h.routingRepo.find
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([{ id: 1, step_order: 1 }, { id: 2, step_order: 3 }]);

        const err: any = await h.service
          .addSupplierPrice(
            { supplierId: 12, itemId: 1, itemType: 'PROCESS', productId: 12, price: 25000 },
            adminUser,
          )
          .catch((e) => e);
        expect(err).toBeInstanceOf(ConflictException);
        expect(err.getStatus()).toBe(409);
        expect(err.getResponse()).toMatchObject({
          code: 'ROUTING_STEP_MISSING',
          productName: 'Áo thun Demo',
          processName: 'May vắt sổ',
          stepOrder: 4,
        });
        expect(h.routingRepo.find).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { product_id: 12, process_id: 1 },
          }),
        );
        expect(h.routingRepo.save).not.toHaveBeenCalled();

        h.routingRepo.find
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([{ id: 1, step_order: 1 }, { id: 2, step_order: 3 }]);

        const created = await h.service.addSupplierPrice(
          {
            supplierId: 12,
            itemId: 1,
            itemType: 'PROCESS',
            productId: 12,
            price: 25000,
            confirmRouting: true,
          },
          adminUser,
        );
        expect(h.permCacheService.hasAny).toHaveBeenCalledWith(1, [{ module: 'PRODUCT', action: 'update' }]);
        expect(created).toMatchObject({
          product_id: 12,
          process_id: 1,
          supplier_id: 12,
          step_name: 'May vắt sổ',
          cost: 25000,
          step_order: 4,
          is_required: true,
        });
      });

      it('branch 3: returns 403 ForbiddenException before 409 when lacking PRODUCT:update or when user is undefined', async () => {
        const hNoPerm = createHarness({ hasProductUpdate: false });
        setupBaseEntities(hNoPerm);
        hNoPerm.routingRepo.find.mockResolvedValue([]);

        const errNoPerm: any = await hNoPerm.service
          .addSupplierPrice(
            {
              supplierId: 12,
              itemId: 1,
              itemType: 'PROCESS',
              productId: 12,
              price: 25000,
            },
            { id: 2, groupId: 5 },
          )
          .catch((e) => e);
        expect(errNoPerm).toBeInstanceOf(ForbiddenException);
        expect(errNoPerm.getStatus()).toBe(403);
        expect(errNoPerm.message).toContain('chưa có công đoạn');
        expect(errNoPerm.message).toContain('Sản phẩm → Quy trình');

        await expect(
          hNoPerm.service.addSupplierPrice(
            {
              supplierId: 12,
              itemId: 1,
              itemType: 'PROCESS',
              productId: 12,
              price: 25000,
              confirmRouting: true,
            },
            { id: 2, groupId: 5 },
          ),
        ).rejects.toThrow(ForbiddenException);

        const hNoUser = createHarness({ hasProductUpdate: true });
        setupBaseEntities(hNoUser);
        hNoUser.routingRepo.find.mockResolvedValue([]);
        await expect(
          hNoUser.service.addSupplierPrice({
            supplierId: 12,
            itemId: 1,
            itemType: 'PROCESS',
            productId: 12,
            price: 25000,
          }),
        ).rejects.toThrow(ForbiddenException);

        expect(hNoPerm.routingRepo.save).not.toHaveBeenCalled();
        expect(hNoUser.routingRepo.save).not.toHaveBeenCalled();
      });

      it('branch 4: returns 409 ROUTING_STEP_OTHER_SUPPLIER and never modifies even with confirmRouting=true', async () => {
        const h = createHarness({ hasProductUpdate: true });
        setupBaseEntities(h);
        const otherRow = {
          id: 44,
          product_id: 12,
          process_id: 1,
          supplier_id: 99,
          supplier: { id: 99, name: 'Xưởng Khác Demo' },
        };
        h.routingRepo.find.mockResolvedValue([otherRow]);

        for (const confirmRouting of [false, true]) {
          const err: any = await h.service
            .addSupplierPrice(
              {
                supplierId: 12,
                itemId: 1,
                itemType: 'PROCESS',
                productId: 12,
                price: 25000,
                confirmRouting,
              },
              adminUser,
            )
            .catch((e) => e);
          expect(err).toBeInstanceOf(ConflictException);
          expect(err.getStatus()).toBe(409);
          expect(err.getResponse()).toMatchObject({
            code: 'ROUTING_STEP_OTHER_SUPPLIER',
            productName: 'Áo thun Demo',
            processName: 'May vắt sổ',
            currentSupplierName: 'Xưởng Khác Demo',
            message:
              'Công đoạn May vắt sổ của sản phẩm Áo thun Demo đang giao cho xưởng Xưởng Khác Demo. Đổi xưởng trong Sản phẩm → Quy trình.',
          });
        }
        expect(h.routingRepo.find).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { product_id: 12, process_id: 1 },
          }),
        );
        expect(h.routingRepo.save).not.toHaveBeenCalled();
      });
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
