import { InventoryController } from './inventory.controller';

describe('InventoryController.getStocks', () => {
  const getAllStocks = jest.fn();
  const controller = new InventoryController({ getAllStocks } as any);
  beforeEach(() => { getAllStocks.mockReset(); });

  it('keeps the unfiltered call when no query is supplied', async () => {
    await controller.getStocks();
    expect(getAllStocks).toHaveBeenCalledWith();
  });

  it('accepts independent filters and up to 200 IDs', async () => {
    await controller.getStocks('3,5');
    expect(getAllStocks).toHaveBeenCalledWith([3, 5], undefined);
    await controller.getStocks(undefined, 'MATERIAL');
    expect(getAllStocks).toHaveBeenCalledWith(undefined, 'MATERIAL');
    const ids = Array.from({ length: 200 }, (_, i) => i + 1);
    await controller.getStocks(ids.join(','), 'PRODUCT');
    expect(getAllStocks).toHaveBeenCalledWith(ids, 'PRODUCT');
  });

  it.each(['', 'abc', '1,,3', '0', '-1', '1.5', '1e2', '2147483648', Array(201).fill(1).join(',')])(
    'rejects invalid item_ids %s', async ids => {
      await expect(controller.getStocks(ids)).rejects.toMatchObject({ status: 400 });
      expect(getAllStocks).not.toHaveBeenCalled();
    },
  );

  it('rejects unknown types', async () => {
    await expect(controller.getStocks('1', 'OTHER')).rejects.toMatchObject({ status: 400 });
    expect(getAllStocks).not.toHaveBeenCalled();
  });
});

describe('InventoryController.getUnlinkedIssues', () => {
  const getUnlinkedIssues = jest.fn();
  const controller = new InventoryController({ getUnlinkedIssues } as any);

  beforeEach(() => {
    jest.resetAllMocks();
    getUnlinkedIssues.mockResolvedValue([]);
  });

  it('delegates without supplierId when query is omitted', async () => {
    await expect(controller.getUnlinkedIssues('8', undefined)).resolves.toEqual([]);
    expect(getUnlinkedIssues).toHaveBeenCalledWith(8, undefined);
  });

  it('parses positive integer supplierId and delegates to service', async () => {
    await expect(controller.getUnlinkedIssues('8', '12')).resolves.toEqual([]);
    expect(getUnlinkedIssues).toHaveBeenCalledWith(8, 12);
  });

  it.each(['', '   ', '0', '-5', '1.5', 'abc', '1e2'])(
    'rejects invalid supplierId query %p with 400',
    async (badValue) => {
      await expect(controller.getUnlinkedIssues('8', badValue)).rejects.toMatchObject({ status: 400 });
      expect(getUnlinkedIssues).not.toHaveBeenCalled();
    },
  );
});

describe('InventoryController warehouse allowed_types enforcement', () => {
  it('blocks adjust and transfer when target warehouse disallows itemType', async () => {
    const { WarehousesService } = await import('./warehouses.service');
    const warehousesService = Object.assign(Object.create(WarehousesService.prototype), {
      assertActiveWarehouse: jest.fn(async (code: string) => {
        if (code === 'KHO_NPL') {
          return { code: 'KHO_NPL', name: 'Kho NPL', is_active: true, allowed_types: ['MATERIAL'] };
        }
        return { code: 'KHO_TP', name: 'Kho TP', is_active: true, allowed_types: ['PRODUCT'] };
      }),
    });
    const inventoryService = {
      adjustStock: jest.fn(async () => ({ id: 1 })),
      transferStock: jest.fn(async () => ({ message: 'ok' })),
    };
    const controller = new InventoryController(inventoryService as any, undefined, warehousesService as any);

    await expect(
      controller.adjust(
        { type: 'IMPORT', itemType: 'PRODUCT', itemId: 1, quantity: 5, warehouse: 'KHO_NPL' } as any,
        { user: { username: 'tester' } },
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(inventoryService.adjustStock).not.toHaveBeenCalled();

    await expect(
      controller.transfer(
        { itemType: 'MATERIAL', itemId: 2, quantity: 3, fromWh: 'KHO_NPL', toWh: 'KHO_TP', note: 'test' },
        { user: { username: 'tester' } },
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(inventoryService.transferStock).not.toHaveBeenCalled();

    await expect(
      controller.transfer(
        { itemType: 'PRODUCT', itemId: 1, quantity: 3, fromWh: 'KHO_BTP', toWh: 'KHO_TP', note: 'test' },
        { user: { username: 'tester' } },
      ),
    ).resolves.toEqual({ message: 'ok' });
    expect(inventoryService.transferStock).toHaveBeenCalledTimes(1);
  });
});

describe('InventoryController.getLowStock', () => {
  const getLowStock = jest.fn().mockResolvedValue({ items: [], total: 0 });
  const controller = new InventoryController({ getLowStock } as any);
  beforeEach(() => { getLowStock.mockClear(); });

  it('dùng mặc định page 1, limit 20', async () => {
    await controller.getLowStock();
    expect(getLowStock).toHaveBeenCalledWith({ page: 1, limit: 20, search: undefined });
  });

  it('chuyển page, limit, search', async () => {
    await controller.getLowStock('2', '100', 'vai');
    expect(getLowStock).toHaveBeenCalledWith({ page: 2, limit: 100, search: 'vai' });
  });

  it.each([['0', undefined], ['abc', undefined], ['-1', undefined], [undefined, '101'], [undefined, '0'], [undefined, '1.5']])(
    'từ chối page=%s limit=%s', async (page, limit) => {
      await expect(controller.getLowStock(page, limit)).rejects.toMatchObject({ status: 400 });
      expect(getLowStock).not.toHaveBeenCalled();
    },
  );
});
