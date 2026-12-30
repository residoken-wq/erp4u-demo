import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ProductsService } from '../products.service';

describe('ProductsService unit tests (TEST-COV15)', () => {
  function createHarness(websiteService?: any) {
    const productQb = {
      where: jest.fn().mockReturnThis(),
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    const productRepo: any = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => (Array.isArray(d) ? d : { id: d.id ?? 1, ...d })),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      createQueryBuilder: jest.fn(() => productQb),
      manager: {
        query: jest.fn().mockResolvedValue([]),
        find: jest.fn().mockResolvedValue([]),
      },
    };
    const bomRepo: any = {
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => d),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const componentRepo: any = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => ({ id: d.id ?? 10, ...d })),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const routingRepo: any = {
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => d),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    routingRepo.manager = {
      transaction: async (work: any) => work({
        getRepository: (entity: any) => entity?.name === 'ProductRouting' ? routingRepo : { findOne: jest.fn() },
      }),
    };
    const logisticRepo: any = {
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => d),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const patternRepo: any = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => ({ id: d.id ?? 20, ...d })),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const supplierRepo: any = {};
    const priceRepo: any = {
      find: jest.fn().mockResolvedValue([]),
    };
    const packingSpecRepo: any = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn(async (d) => ({ id: d.id ?? 30, ...d })),
      remove: jest.fn(async (d) => d),
    };
    const categoriesService: any = {};

    const service = new ProductsService(
      productRepo,
      bomRepo,
      componentRepo,
      routingRepo,
      logisticRepo,
      patternRepo,
      supplierRepo,
      priceRepo,
      packingSpecRepo,
      categoriesService,
      websiteService,
    );

    return {
      service,
      productRepo,
      productQb,
      bomRepo,
      componentRepo,
      routingRepo,
      logisticRepo,
      patternRepo,
      priceRepo,
      packingSpecRepo,
    };
  }

  it('onModuleInit runs DDL safely and swallows query errors', async () => {
    const { service, productRepo } = createHarness();
    productRepo.manager.query.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ reg_deliveries: 'sales_deliveries', reg_components: 'product_components' }]);
    await service.onModuleInit();
    expect(productRepo.manager.query).toHaveBeenCalled();

    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    productRepo.manager.query.mockRejectedValueOnce(new Error('DB offline'));
    await expect(service.onModuleInit()).resolves.toBeUndefined();
    errSpy.mockRestore();
  });

  it('findAll, searchProducts, findOne, findOneBySku and website config handle found/missing cases', async () => {
    const websiteService = {
      getProductWebsiteConfig: jest.fn().mockResolvedValue({ customization_config: { color: 'red' } }),
      saveProductWebsiteConfig: jest.fn().mockResolvedValue({ ok: true }),
    };
    const { service, productRepo, productQb } = createHarness(websiteService);

    productRepo.find.mockResolvedValueOnce([{ id: 1, sku: 'SP-01', name: 'Demo 01', product_type: 'SINGLE' }]);
    const all = await service.findAll();
    expect(all).toHaveLength(1);

    productQb.getMany.mockResolvedValueOnce([{ id: 1, sku: 'SP-01' }]);
    expect(await service.searchProducts('SP-01')).toHaveLength(1);

    productRepo.findOne.mockResolvedValueOnce(null);
    expect(await service.findOne(999)).toBeNull();

    productRepo.findOne.mockResolvedValueOnce({ id: 2, sku: 'SP-02', product_type: 'SINGLE' });
    const found = await service.findOne(2);
    expect((found as any).customization_config).toEqual({ color: 'red' });

    websiteService.getProductWebsiteConfig.mockRejectedValueOnce(new Error('missing table'));
    productRepo.findOne.mockResolvedValueOnce({ id: 3, sku: 'SP-03', product_type: 'SINGLE' });
    const foundBySku = await service.findOneBySku('SP-03');
    expect(foundBySku?.id).toBe(3);

    expect(await service.getWebsiteConfig(3)).toEqual({ customization_config: { color: 'red' } });
    await expect(service.saveWebsiteConfig(3, { enabled: true })).resolves.toEqual({ ok: true });

    const { service: noWebService } = createHarness();
    expect(await noWebService.getWebsiteConfig(1)).toBeNull();
    await expect(noWebService.saveWebsiteConfig(1, {})).rejects.toThrow(NotFoundException);
  });

  it('create and update handle cleanData and duplicate SKU conflict (23505)', async () => {
    const { service, productRepo } = createHarness();
    await service.create({
      sku: 'SP-NEW',
      name: 'San pham Demo',
      front_color: 'Blue',
      tags: ['demo'],
      website_display_name: 'SP Web',
      contact_for_price: true,
      image_url: '/uploads/a.png',
    } as any);
    expect(productRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        sku: 'SP-NEW',
        attributes: expect.objectContaining({ front_color: 'Blue' }),
        tags: ['demo'],
      }),
    );

    productRepo.save.mockRejectedValueOnce({ code: '23505' });
    await expect(service.create({ sku: 'DUP-01' })).rejects.toThrow(ConflictException);

    productRepo.update.mockRejectedValueOnce({ code: '23505' });
    await expect(service.update(1, { sku: 'DUP-01' })).rejects.toThrow(ConflictException);

    productRepo.findOne.mockResolvedValueOnce({ id: 1, sku: 'SP-NEW' });
    expect(await service.update(1, { name: 'Updated' })).toEqual({ id: 1, sku: 'SP-NEW' });
    // remove: xem products-delete.spec.ts (DEL-SOFT)
  });

  describe('createVariant & syncToVariants', () => {
    it('throws NotFoundException or ConflictException on invalid SKUs', async () => {
      const { service, productRepo } = createHarness();
      productRepo.findOne.mockResolvedValueOnce(null);
      await expect(
        service.createVariant({ baseSku: 'MISSING', newSku: 'NEW', attributes: {} } as any),
      ).rejects.toThrow(NotFoundException);

      productRepo.findOne
        .mockResolvedValueOnce({ id: 1, sku: 'BASE' })
        .mockResolvedValueOnce({ id: 2, sku: 'EXISTS' });
      await expect(
        service.createVariant({ baseSku: 'BASE', newSku: 'EXISTS', attributes: {} } as any),
      ).rejects.toThrow(ConflictException);
    });

    it('clones BOM, routing, logistics, pattern and recalculates cost', async () => {
      const { service, productRepo, bomRepo, routingRepo, logisticRepo, patternRepo } = createHarness();
      productRepo.findOne
        .mockResolvedValueOnce({ id: 1, sku: 'BASE', name: 'Ao Demo', category_link: { profit_margin: 25 } })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 99, sku: 'VAR-01', product_type: 'SINGLE', category_link: { profit_margin: 25 } });
      productRepo.save.mockImplementation(async (d) => ({ id: d.id ?? 99, ...d }));
      bomRepo.find.mockResolvedValueOnce([{ id: 1, product_id: 1, material_id: 5, quantity: 2 }]);
      routingRepo.find.mockResolvedValueOnce([{ id: 2, product_id: 1, step_name: 'May', cost: 1000, is_required: true }]);
      logisticRepo.find.mockResolvedValueOnce([{ id: 3, product_id: 1, name: 'Ship', cost: 500 }]);
      patternRepo.findOne.mockResolvedValueOnce({ id: 4, product_id: 1, note: 'Pattern' });

      const variant = await service.createVariant({
        baseSku: 'BASE',
        newSku: 'VAR-01',
        attributes: { size: 'L' },
      } as any);

      expect(variant.sku).toBe('VAR-01');
      expect(bomRepo.save).toHaveBeenCalled();
      expect(routingRepo.save).toHaveBeenCalled();
      expect(logisticRepo.save).toHaveBeenCalled();
      expect(patternRepo.save).toHaveBeenCalled();
    });

    it('syncToVariants throws 404 if source missing and syncs target variants', async () => {
      const { service, productRepo, bomRepo, routingRepo, logisticRepo, patternRepo } = createHarness();
      productRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.syncToVariants(999)).rejects.toThrow(NotFoundException);

      productRepo.findOne
        .mockResolvedValueOnce({ id: 1, sku: 'SRC', name: 'Ao', category: 'Cat1' })
        .mockResolvedValue({ id: 2, sku: 'TGT', product_type: 'SINGLE' });
      productRepo.find.mockResolvedValueOnce([
        { id: 1, sku: 'SRC', name: 'Ao', category: 'Cat1' },
        { id: 2, sku: 'TGT', name: 'Ao', category: 'Cat1' },
      ]);
      bomRepo.find.mockResolvedValueOnce([{ id: 1, material_id: 10, quantity: 1 }]).mockResolvedValue([]);
      routingRepo.find.mockResolvedValueOnce([{ id: 2, step_name: 'Cat', cost: 100 }]).mockResolvedValue([]);
      logisticRepo.find.mockResolvedValueOnce([{ id: 3, name: 'Box', cost: 200 }]).mockResolvedValue([]);
      patternRepo.findOne
        .mockResolvedValueOnce({ id: 4, image_url: '/p.png', fabric_width: 150, fabric_yield: 1.2, details: {}, note: 'n' })
        .mockResolvedValueOnce({ id: 8, product_id: 2 });

      const res = await service.syncToVariants(1);
      expect(res).toEqual({ message: 'Synced' });
      expect(patternRepo.update).toHaveBeenCalled();
    });
  });

  describe('BOM, routing, logistics, pattern & copy operations', () => {
    it('getPattern/savePattern handles create and update branches', async () => {
      const { service, patternRepo } = createHarness();
      patternRepo.findOne.mockResolvedValueOnce(null);
      await service.savePattern(1, { fabric_width: 160, note: 'New' });
      expect(patternRepo.save).toHaveBeenCalledWith(expect.objectContaining({ product_id: 1, fabric_width: 160 }));

      patternRepo.findOne.mockResolvedValueOnce({ id: 20, product_id: 1 });
      await service.savePattern(1, { image_url: '/a.png', fabric_width: 140, fabric_yield: 2, details: [], note: 'Upd' });
      expect(patternRepo.save).toHaveBeenCalledWith(expect.objectContaining({ id: 20, note: 'Upd' }));
      await service.getPattern(1);
    });

    function routingHarness() {
      const harness = createHarness();
      const txRouting = { delete: jest.fn(), save: jest.fn(async rows => rows) };
      const txPrice = { find: jest.fn() };
      const txProduct = { findOne: jest.fn().mockResolvedValue({ id: 1 }) };
      const rollback = jest.fn();
      const manager = {
        getRepository: (entity: Function) => {
          if (entity.name === 'ProductRouting') return txRouting;
          if (entity.name === 'SupplierMaterial') return txPrice;
          if (entity.name === 'Product') return txProduct;
          throw new Error(entity.name);
        },
      };
      const transaction = jest.fn(async work => {
        try {
          return await work(manager);
        } catch (error) {
          rollback();
          throw error;
        }
      });
      harness.routingRepo.manager = { transaction };
      return { ...harness, txRouting, txPrice, txProduct, rollback, transaction };
    }

    it('rejects repeated processes before deleting the old routing', async () => {
      const { service, transaction, txRouting, routingRepo } = routingHarness();
      await expect(service.saveRoutings(1, [
        { process_id: 7, supplier_id: 1 },
        { process_id: '7', supplier_id: 2, step_name: 'May' },
      ])).rejects.toMatchObject({
        status: 400,
        message: 'Công đoạn "May" bị lặp trong quy trình. Mỗi công đoạn chỉ xuất hiện một lần.',
      });
      expect(transaction).not.toHaveBeenCalled();
      expect(txRouting.delete).not.toHaveBeenCalled();
      expect(routingRepo.delete).not.toHaveBeenCalled();
    });

    it('saves distinct processes alongside steps without process IDs', async () => {
      const { service, txRouting } = routingHarness();
      const saved = await service.saveRoutings(1, [
        { process_id: 1 }, { process_id: 2 }, { process_id: null }, { step_name: 'Kiểm tra' },
      ]);
      expect(saved.map(row => row.process_id)).toEqual([1, 2, null, null]);
      expect(txRouting.save).toHaveBeenCalledWith(saved);
    });

    it.each(['price', 'save'])('rolls back routing replacement on %s failure', async failure => {
      const { service, routingRepo, priceRepo, productRepo, txRouting, txPrice, rollback, transaction } = routingHarness();
      const error = new Error(failure);
      txPrice.find.mockResolvedValue([]);
      if (failure === 'price') txPrice.find.mockRejectedValueOnce(error);
      else txRouting.save.mockRejectedValueOnce(error);

      await expect(service.saveRoutings(1, [{ supplier_id: 10, process_id: 1 }])).rejects.toBe(error);
      expect(transaction).toHaveBeenCalledTimes(1);
      expect(txRouting.delete).toHaveBeenCalledWith({ product_id: 1 });
      expect(rollback).toHaveBeenCalledTimes(1);
      expect(routingRepo.delete).not.toHaveBeenCalled();
      expect(routingRepo.save).not.toHaveBeenCalled();
      expect(priceRepo.find).not.toHaveBeenCalled();
      expect(productRepo.findOne).not.toHaveBeenCalled();
    });

    it('locks the product row and maps a routing unique violation to 409', async () => {
      const { service, txRouting, txProduct } = routingHarness();
      txRouting.save.mockRejectedValueOnce({
        driverError: { code: '23505', constraint: 'UQ_product_routings_product_process' },
      });
      await expect(service.saveRoutings(1, [{ process_id: 1 }])).rejects.toMatchObject({
        status: 409,
        message: 'Công đoạn của sản phẩm vừa được người khác lưu. Tải lại rồi thử lại.',
      });
      expect(txProduct.findOne).toHaveBeenCalledWith({ where: { id: 1 }, lock: { mode: 'pessimistic_write' } });
    });

    it('saveBoms, saveRoutings (with price fallback) and saveLogistics handle empty arrays and persistence', async () => {
      const { service, productRepo, bomRepo, txPrice, txRouting, transaction, logisticRepo } = routingHarness();
      expect(await service.saveBoms(1, null as any)).toEqual([]);
      expect(await service.saveRoutings(1, null as any)).toEqual([]);
      expect(transaction).not.toHaveBeenCalled();
      expect(await service.saveLogistics(1, null as any)).toEqual([]);

      expect(await service.getProductBOM('NONE')).toEqual([]);
      productRepo.findOne.mockResolvedValueOnce({ id: 1, sku: 'SP-1' });
      await service.getBomByProductSku('SP-1');

      productRepo.findOne.mockResolvedValue({ id: 1, sku: 'SP-1', product_type: 'SINGLE' });
      await service.saveBoms(1, [{ material_id: 5, quantity: 2, waste_percent: 10 }, { quantity: 1 }]);
      expect(bomRepo.delete).toHaveBeenCalledWith({ product_id: 1 });

      txPrice.find
        .mockResolvedValueOnce([{ product_id: 1, price: 3000 }, { product_id: null, price: 2000 }])
        .mockResolvedValueOnce([{ product_id: null, price: 2500 }]);
      const savedR = await service.saveRoutings(1, [
        { supplier_id: 10, process_id: 1, cost: 0, step_name: 'S1', is_required: true },
        { supplier_id: 10, process_id: 2, cost: 0, step_name: 'S2', is_required: false },
      ]);
      expect(transaction).toHaveBeenCalledTimes(1);
      expect(txRouting.delete).toHaveBeenCalledWith({ product_id: 1 });
      expect(savedR).toEqual([
        { product_id: 1, supplier_id: 10, process_id: 1, step_name: 'S1', cost: 3000, is_required: true },
        { product_id: 1, supplier_id: 10, process_id: 2, step_name: 'S2', cost: 2500, is_required: false },
      ]);
      expect(txRouting.save).toHaveBeenCalledWith(savedR);

      await service.saveLogistics(1, [{ id: 99, name: 'Van chuyen', cost: 1500, note: 'Test' }]);
      expect(logisticRepo.create).toHaveBeenCalledWith({ name: 'Van chuyen', cost: 1500, note: 'Test', product_id: 1 });
    });

    it('copyBom, copyRoutings, copyLogistics, copySemiFinished enforce 404/400 guards and copy records', async () => {
      const { service, productRepo, bomRepo, routingRepo, logisticRepo, componentRepo } = createHarness();
      productRepo.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
      await expect(service.copyBom('A', 'B')).rejects.toThrow(NotFoundException);

      productRepo.findOne.mockResolvedValueOnce({ id: 1, sku: 'A' }).mockResolvedValueOnce({ id: 2, sku: 'B' });
      bomRepo.find.mockResolvedValueOnce([]);
      await expect(service.copyBom('A', 'B')).rejects.toThrow(BadRequestException);

      productRepo.findOne
        .mockResolvedValueOnce({ id: 1, sku: 'A' })
        .mockResolvedValueOnce({ id: 2, sku: 'B' })
        .mockResolvedValueOnce({ id: 2, sku: 'B', product_type: 'SINGLE' });
      bomRepo.find.mockResolvedValueOnce([{ material_id: 3, quantity: 2, waste_percent: 5 }]).mockResolvedValueOnce([]);
      await expect(service.copyBom('A', 'B')).resolves.toMatchObject({ message: expect.stringContaining('1') });

      productRepo.findOne.mockResolvedValueOnce({ id: 1, sku: 'A' }).mockResolvedValueOnce({ id: 2, sku: 'B' });
      routingRepo.find.mockResolvedValueOnce([]);
      await expect(service.copyRoutings('A', 'B')).rejects.toThrow(BadRequestException);

      productRepo.findOne
        .mockResolvedValueOnce({ id: 1, sku: 'A' })
        .mockResolvedValueOnce({ id: 2, sku: 'B' })
        .mockResolvedValueOnce({ id: 2, sku: 'B', product_type: 'SINGLE' });
      routingRepo.find.mockResolvedValueOnce([{ process_id: 1, supplier_id: 2, step_name: 'Cut', cost: 500, is_required: true }]).mockResolvedValueOnce([]);
      await expect(service.copyRoutings('A', 'B')).resolves.toMatchObject({ message: expect.stringContaining('1') });

      productRepo.findOne.mockResolvedValueOnce({ id: 1, sku: 'A' }).mockResolvedValueOnce({ id: 2, sku: 'B' });
      logisticRepo.find.mockResolvedValueOnce([]);
      await expect(service.copyLogistics('A', 'B')).rejects.toThrow(BadRequestException);

      productRepo.findOne
        .mockResolvedValueOnce({ id: 1, sku: 'A' })
        .mockResolvedValueOnce({ id: 2, sku: 'B' })
        .mockResolvedValueOnce({ id: 2, sku: 'B', product_type: 'SINGLE' });
      logisticRepo.find.mockResolvedValueOnce([{ name: 'Box', cost: 100, note: 'n' }]).mockResolvedValueOnce([]);
      await expect(service.copyLogistics('A', 'B')).resolves.toMatchObject({ message: expect.stringContaining('1') });

      productRepo.findOne.mockResolvedValueOnce({ id: 1, sku: 'A' }).mockResolvedValueOnce({ id: 2, sku: 'B' });
      componentRepo.find.mockResolvedValueOnce([]);
      await expect(service.copySemiFinished('A', 'B')).rejects.toThrow(BadRequestException);

      productRepo.findOne
        .mockResolvedValueOnce({ id: 1, sku: 'A', name: 'Source' })
        .mockResolvedValueOnce({ id: 2, sku: 'B', name: 'Target' })
        .mockResolvedValueOnce({ id: 2, sku: 'B', product_type: 'SINGLE' });
      componentRepo.find
        .mockResolvedValueOnce([
          { id: 10, quantity: 2, sort_order: 1, include_in_cost: true, child_product: { id: 50, sku: 'A_BTP1', name: 'Source BTP', unit: 'cai', cost_price: 4000, product_type: 'SEMI_FINISHED' } },
        ])
        .mockResolvedValueOnce([{ id: 11, child_product: { product_type: 'SEMI_FINISHED' } }])
        .mockResolvedValueOnce([]);
      bomRepo.find.mockResolvedValueOnce([{ material_id: 9, quantity: 1, waste_percent: 0 }]).mockResolvedValueOnce([]);
      const btpRes = await service.copySemiFinished('A', 'B');
      expect(btpRes.message).toContain('1');
      expect(componentRepo.delete).toHaveBeenCalledWith([11]);
    });
  });

  describe('costing, bulk updates, components & sales history', () => {
    it('calculateCostPrice handles 404, standard with BTP/waste/routing, combo, margin fallback and persist=false', async () => {
      const { service, productRepo, bomRepo, routingRepo, logisticRepo, componentRepo } = createHarness();
      productRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.calculateCostPrice('NOPE')).rejects.toThrow(NotFoundException);

      // Standard product with BOM (waste 10%), required/optional routing, logistics, included/excluded BTP
      productRepo.findOne.mockResolvedValueOnce({
        id: 1,
        sku: 'STD-1',
        product_type: 'SINGLE',
        profit_margin: 0,
        category_link: { profit_margin: 0 },
      });
      bomRepo.find.mockResolvedValueOnce([
        { quantity: 2, waste_percent: 10, material: { cost_price: 1000 } }, // 2200
      ]);
      routingRepo.find.mockResolvedValueOnce([
        { cost: 500, is_required: true },
        { cost: 999, is_required: false },
      ]);
      logisticRepo.find.mockResolvedValueOnce([{ cost: 300 }]);
      componentRepo.find.mockResolvedValueOnce([
        { include_in_cost: true, quantity: 2, child_product: { cost_price: 1000 } }, // 2000
        { include_in_cost: false, quantity: 1, child_product: { cost_price: 5000 } }, // ignored
      ]);

      const res = await service.calculateCostPrice('STD-1', false);
      expect(res).toMatchObject({
        sku: 'STD-1',
        new_cost_price: 5000,
        margin_used: 30,
        new_base_price: 8000, // ceil(5000 / 0.7 / 1000) * 1000 = 8000
        breakdowns: { boms: 2200, routings: 500, logistics: 300, btp: 2000, components: 2000 },
      });
      expect(productRepo.save).not.toHaveBeenCalled();

      // Invalid margin >= 100 returns cost as selling price
      productRepo.findOne.mockResolvedValueOnce({ id: 2, sku: 'CMB-1', product_type: 'COMBO', profit_margin: 100 });
      componentRepo.find.mockResolvedValueOnce([
        { quantity: 2, child_product: { product_type: 'SINGLE', cost_price: 3000 } },
        { quantity: 1, child_product: { product_type: 'SEMI_FINISHED', cost_price: 9000 } }, // excluded in COMBO
      ]);
      const comboRes = await service.calculateCostPrice('CMB-1', true);
      expect(comboRes).toMatchObject({ new_cost_price: 6000, new_base_price: 6000 });
      expect(productRepo.save).toHaveBeenCalled();
    });

    it('calculateAllCosts processes standard products before combos', async () => {
      const { service, productRepo } = createHarness();
      productRepo.find.mockResolvedValueOnce([
        { id: 2, sku: 'CMB', product_type: 'COMBO' },
        { id: 1, sku: 'STD', product_type: 'SINGLE' },
      ]);
      const spy = jest.spyOn(service, 'calculateCostPrice').mockResolvedValue({} as any);
      const res = await service.calculateAllCosts();
      expect(res).toEqual({ message: 'Updated 2 products', count: 2 });
      expect(spy.mock.calls.map((c) => c[0])).toEqual(['STD', 'CMB']);
      spy.mockRestore();
    });

    it('getCostBreakdowns returns {} on empty input and aggregates multi-product breakdowns', async () => {
      const { service, bomRepo, routingRepo, logisticRepo, componentRepo } = createHarness();
      expect(await service.getCostBreakdowns([])).toEqual({});

      bomRepo.find.mockResolvedValueOnce([{ product_id: 1, quantity: 2, waste_percent: 0, material: { cost_per_unit: 500 } }]);
      routingRepo.find.mockResolvedValueOnce([{ product_id: 1, cost: 300 }]);
      logisticRepo.find.mockResolvedValueOnce([{ product_id: 2, cost: 400 }]);
      componentRepo.find.mockResolvedValueOnce([
        { parent_product: { id: 1 }, include_in_cost: true, quantity: 1, child_product: { product_type: 'SEMI_FINISHED', cost_price: 200 } },
        { parent_product: { id: 2 }, include_in_cost: false, quantity: 2, child_product: { product_type: 'SINGLE', cost_price: 1000 } },
      ]);

      const bd = await service.getCostBreakdowns([1, 2]);
      expect(bd[1]).toEqual({ boms: 1000, routings: 300, logistics: 0, components: 200 });
      expect(bd[2]).toEqual({ boms: 0, routings: 0, logistics: 400, components: 2000 });
    });

    it('updatePricesByCategory and updateSizesByCategory handle edge cases and skip pre-populated records', async () => {
      const { service, productRepo } = createHarness();
      productRepo.find.mockResolvedValueOnce([
        { id: 1, cost_price: 7000, profit_margin: null },
        { id: 2, cost_price: 7000, profit_margin: 40 },
      ]);
      await service.updatePricesByCategory(10, 30);
      expect(productRepo.save).toHaveBeenCalledTimes(1);

      expect(await service.updateSizesByCategory(10, '')).toBe(0);
      productRepo.find.mockResolvedValueOnce([
        { id: 1, attributes: '{"color":"red"}' },
        { id: 2, attributes: 'bad-json' },
        { id: 3, attributes: { size: 'M' } },
      ]);
      const updated = await service.updateSizesByCategory(10, 'XL');
      expect(updated).toBe(2);
    });

    it('component CRUD, importFromExcel, and getSalesHistory cover missing and valid branches', async () => {
      const { service, productRepo, componentRepo } = createHarness();
      productRepo.findOne.mockResolvedValueOnce(null);
      expect(await service.getComboComponents('NONE')).toEqual([]);

      productRepo.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
      await expect(service.addComponent('P', 'C', 1)).rejects.toThrow(NotFoundException);

      productRepo.findOne
        .mockResolvedValueOnce({ id: 1, sku: 'P' })
        .mockResolvedValueOnce({ id: 2, sku: 'C' })
        .mockResolvedValueOnce({ id: 1, sku: 'P', product_type: 'COMBO' });
      componentRepo.findOne.mockResolvedValueOnce(null);
      await service.addComponent('P', 'C', 3);
      expect(componentRepo.save).toHaveBeenCalled();

      componentRepo.findOne.mockResolvedValueOnce({ id: 7, parent_product: { sku: 'P' } });
      productRepo.findOne.mockResolvedValueOnce({ id: 1, sku: 'P', product_type: 'COMBO' });
      expect(await service.removeComponent(7)).toEqual({ message: 'Deleted' });

      expect(await service.saveComponents(1, null as any)).toEqual([]);
      productRepo.findOne
        .mockResolvedValueOnce({ id: 2, sku: 'C' })
        .mockResolvedValueOnce({ id: 1, sku: 'P', product_type: 'COMBO' })
        .mockResolvedValueOnce({ id: 1, sku: 'P', product_type: 'COMBO' });
      await expect(service.saveComponents(1, [{ sku: 'C', quantity: 2, include_in_cost: true }])).resolves.toEqual({ message: 'Updated' });

      expect(await service.importFromExcel(Buffer.from(''))).toBe(0);

      productRepo.findOne.mockResolvedValueOnce(null);
      expect(await service.getSalesHistory(99)).toEqual([]);

      productRepo.findOne.mockResolvedValueOnce({ id: 1, sku: 'SP-01' });
      productRepo.manager.query.mockResolvedValueOnce([{ order_code: 'SO-01' }]);
      expect(await service.getSalesHistory(1)).toEqual([{ order_code: 'SO-01' }]);
    });

    it('getSalesHistory excludes internal production orders in SQL while keeping customer orders', async () => {
      const { service, productRepo } = createHarness();
      const rows = [
        { order_code: 'SO-CUST-01', customer_id: 10, customer_name: 'Khách hàng Demo 01', quantity: 5 },
        { order_code: 'SO-INT-01', customer_id: null, customer_name: 'Sản Xuất Nội Bộ', quantity: 50 },
        { order_code: 'SO-INT-02', customer_id: null, customer_name: '  Sản Xuất Nội Bộ  ', quantity: 20 },
      ];
      productRepo.findOne.mockResolvedValueOnce({ id: 1, sku: 'SP-01' });
      productRepo.manager.query.mockImplementationOnce(async (sql: string, params: any[]) => {
        expect(sql).toContain('WHERE (soi.product_id = $1 OR soi.sku = $2)');
        expect(sql).toContain("AND NOT (so.customer_id IS NULL AND TRIM(COALESCE(so.customer_name, '')) = $3)");
        expect(params).toEqual([1, 'SP-01', 'Sản Xuất Nội Bộ']);
        return rows.filter(
          (r) => !(r.customer_id == null && String(r.customer_name ?? '').trim() === params[2]),
        );
      });

      const history = await service.getSalesHistory(1);
      expect(history).toEqual([
        { order_code: 'SO-CUST-01', customer_id: 10, customer_name: 'Khách hàng Demo 01', quantity: 5 },
      ]);
    });

    it('getSalesHistory aggregates returned_quantity and returned_amount only from RECEIVED/COMPLETED returns', async () => {
      const { service, productRepo } = createHarness();
      const orderItems = [
        { id: 101, order_code: 'SO-01', quantity: 10, unit_price: 50000, total_price: 500000 },
        { id: 102, order_code: 'SO-02', quantity: 4, unit_price: 50000, total_price: 200000 },
      ];
      const returnRows = [
        { sales_order_item_id: 101, return_status: 'RECEIVED', received_quantity: 2, line_total: 100000 },
        { sales_order_item_id: 101, return_status: 'COMPLETED', received_quantity: 1, line_total: 50000 },
        { sales_order_item_id: 101, return_status: 'APPROVED', received_quantity: 0, line_total: 100000 },
        { sales_order_item_id: 101, return_status: 'CANCELLED', received_quantity: 2, line_total: 100000 },
        { sales_order_item_id: 102, return_status: 'DRAFT', received_quantity: 0, line_total: 50000 },
      ];

      productRepo.findOne.mockResolvedValueOnce({ id: 1, sku: 'SP-01' });
      productRepo.manager.query.mockImplementationOnce(async (sql: string, params: any[]) => {
        expect(sql).toContain('COALESCE(ret.returned_quantity, 0) as returned_quantity');
        expect(sql).toContain('COALESCE(ret.returned_amount, 0) as returned_amount');
        expect(sql).toContain('FROM sales_return_items ri');
        expect(sql).toContain('INNER JOIN sales_returns sr ON ri.sales_return_id = sr.id');
        expect(sql).toContain("WHERE sr.status IN ('RECEIVED', 'COMPLETED')");
        expect(sql).toContain('GROUP BY ri.sales_order_item_id');
        expect(params).toEqual([1, 'SP-01', 'Sản Xuất Nội Bộ']);

        const settledStatuses = new Set(['RECEIVED', 'COMPLETED']);
        return orderItems.map((oi) => {
          const matched = returnRows.filter(
            (r) => r.sales_order_item_id === oi.id && settledStatuses.has(r.return_status),
          );
          return {
            ...oi,
            returned_quantity: matched.reduce((sum, r) => sum + r.received_quantity, 0),
            returned_amount: matched.reduce((sum, r) => sum + r.line_total, 0),
          };
        });
      });

      const history = await service.getSalesHistory(1);
      expect(history).toEqual([
        {
          id: 101,
          order_code: 'SO-01',
          quantity: 10,
          unit_price: 50000,
          total_price: 500000,
          returned_quantity: 3,
          returned_amount: 150000,
        },
        {
          id: 102,
          order_code: 'SO-02',
          quantity: 4,
          unit_price: 50000,
          total_price: 200000,
          returned_quantity: 0,
          returned_amount: 0,
        },
      ]);
    });
  });

  describe('packing specs', () => {
    it('getPackingSpecs filters by category_id/product_id and handles query errors', async () => {
      const { service, packingSpecRepo, productRepo } = createHarness();
      packingSpecRepo.find.mockResolvedValueOnce([
        { id: 1, name: 'Global', category_ids: [], product_ids: [], category_id: null, product_id: null },
        { id: 2, name: 'Cat1', category_ids: [], product_ids: [], category_id: 10, product_id: 20 },
      ]);
      productRepo.manager.find.mockResolvedValueOnce([{ id: 10, name: 'Cat Demo' }]);
      productRepo.find.mockResolvedValueOnce([{ id: 20, name: 'Prod Demo', sku: 'P-20' }]);

      const byCat = await service.getPackingSpecs({ category_id: 99 });
      expect(byCat).toHaveLength(1);
      expect(byCat[0].id).toBe(1);

      packingSpecRepo.find.mockResolvedValueOnce([
        { id: 1, name: 'Global', category_ids: [], product_ids: [] },
        { id: 2, name: 'P20', category_ids: [10], product_ids: [20] },
      ]);
      productRepo.manager.find.mockResolvedValueOnce([]);
      productRepo.find.mockResolvedValueOnce([]);
      const byProd = await service.getPackingSpecs({ product_id: 20 });
      expect(byProd).toHaveLength(2);

      const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
      packingSpecRepo.find.mockRejectedValueOnce(new Error('fail'));
      expect(await service.getPackingSpecs()).toEqual([]);
      errSpy.mockRestore();
    });

    it('getPackingSpecs lite giữ tên loại, chuẩn hoá ID và không tải bảng sản phẩm', async () => {
      const { service, packingSpecRepo, productRepo } = createHarness();
      packingSpecRepo.find.mockResolvedValueOnce([
        { id: 1, name: 'Global', category_ids: [], product_ids: [], category_id: null, product_id: null },
        { id: 2, name: 'Cat cũ', category_ids: null, product_ids: null, category_id: 10, product_id: 20 },
        { id: 3, name: 'Nhiều loại', category_ids: [10, 11], product_ids: [21], category_id: null, product_id: null },
      ]);
      productRepo.manager.find.mockResolvedValueOnce([{ id: 10, name: 'Loại Test 01' }, { id: 11, name: 'Loại Test 02' }]);

      const rows: any[] = await service.getPackingSpecs({ lite: true });

      expect(productRepo.find).not.toHaveBeenCalled();
      expect(packingSpecRepo.find).toHaveBeenCalledWith(expect.not.objectContaining({ relations: expect.anything() }));
      expect(rows.map(r => r.category_ids)).toEqual([[], [10], [10, 11]]);
      expect(rows.map(r => r.product_ids)).toEqual([[], [20], [21]]);
      expect(rows[1].categories).toEqual([{ id: 10, name: 'Loại Test 01' }]);
      expect(rows[2].categories.map((c: any) => c.name)).toEqual(['Loại Test 01', 'Loại Test 02']);
      expect(rows[0].categories).toEqual([]);
    });

    it('createPackingSpec, updatePackingSpec and deletePackingSpec compute volumetric weight and throw 404 when missing', async () => {
      const { service, packingSpecRepo } = createHarness();
      const created = await service.createPackingSpec({
        name: '  Thung carton  ',
        length_cm: 60,
        width_cm: 40,
        height_cm: 30,
        category_ids: [1, 2],
      });
      expect(created).toMatchObject({
        name: 'Thung carton',
        volumetric_weight_gram: 12000,
        category_id: 1,
      });

      packingSpecRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.updatePackingSpec(999, { name: 'X' })).rejects.toThrow(NotFoundException);

      packingSpecRepo.findOne.mockResolvedValueOnce({
        id: 5,
        name: 'Old',
        length_cm: 10,
        width_cm: 10,
        height_cm: 10,
        category_ids: [],
        product_ids: [],
      });
      const updated = await service.updatePackingSpec(5, { name: '  New  ', length_cm: 30, product_id: 7 });
      expect(updated).toMatchObject({ name: 'New', volumetric_weight_gram: 500, product_id: 7 });

      packingSpecRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.deletePackingSpec(999)).rejects.toThrow(NotFoundException);

      packingSpecRepo.findOne.mockResolvedValueOnce({ id: 5 });
      await expect(service.deletePackingSpec(5)).resolves.toEqual({ message: 'Đã xóa quy cách đóng gói' });
    });
  });
});
