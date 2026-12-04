import { InventoryController } from './inventory.controller';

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
