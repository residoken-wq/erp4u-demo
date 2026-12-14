import { BadRequestException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { Warehouse } from '../entities/warehouse.entity';
import { InventoryStock } from '../inventory-stock.entity';
import { lockStocksInOrder, lockWarehousesShared } from '../inventory-lock.helper';

function mockManager(warehouseCodes: string[]) {
  const query = {
    select: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    setLock: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(warehouseCodes.map((code, id) => ({ id, code }))),
  };
  const stockRepo = { findOne: jest.fn().mockResolvedValue(null) };
  const warehouseRepo = { createQueryBuilder: jest.fn().mockReturnValue(query) };
  const getRepository = jest.fn((entity) => entity === Warehouse ? warehouseRepo : stockRepo);
  const manager = { getRepository } as unknown as EntityManager;
  return { manager, query, stockRepo, getRepository };
}

describe('inventory warehouse locks', () => {
  it('locks distinct warehouse codes in ascending order with a shared lock', async () => {
    const { manager, query, getRepository } = mockManager(['KHO_A', 'KHO_B']);

    await lockWarehousesShared(['KHO_B', 'KHO_A', 'KHO_B'], manager);

    expect(getRepository).toHaveBeenCalledWith(Warehouse);
    expect(query.where).toHaveBeenCalledWith('warehouse.code = ANY(:codes)', {
      codes: ['KHO_A', 'KHO_B'],
    });
    expect(query.orderBy).toHaveBeenCalledWith('warehouse.code', 'ASC');
    expect(query.setLock).toHaveBeenCalledWith('pessimistic_read');
  });

  it('rejects a missing warehouse before locking stock rows', async () => {
    const { manager, stockRepo } = mockManager([]);

    const result = lockStocksInOrder([
      { warehouseCode: 'KHO_A', itemType: 'PRODUCT', itemId: 1 },
    ], manager);

    await expect(result).rejects.toBeInstanceOf(BadRequestException);
    await expect(result).rejects.toThrow('Kho KHO_A không tồn tại hoặc đã bị xoá');
    expect(stockRepo.findOne).not.toHaveBeenCalled();
  });

  it('locks the warehouse before locking the stock row', async () => {
    const { manager, query, stockRepo, getRepository } = mockManager(['KHO_A']);

    await lockStocksInOrder([{ warehouseCode: 'KHO_A', itemType: 'PRODUCT', itemId: 1 }], manager);

    expect(getRepository).toHaveBeenCalledWith(InventoryStock);
    expect(stockRepo.findOne).toHaveBeenCalledWith({
      where: { warehouse_code: 'KHO_A', item_type: 'PRODUCT', item_id: 1 },
      lock: { mode: 'pessimistic_write' },
    });
    expect(query.getMany.mock.invocationCallOrder[0])
      .toBeLessThan(stockRepo.findOne.mock.invocationCallOrder[0]);
  });
});
