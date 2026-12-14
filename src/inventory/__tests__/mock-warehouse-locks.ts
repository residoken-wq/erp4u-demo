import type { EntityManager } from 'typeorm';
import { Warehouse } from '../entities/warehouse.entity';

// These service tests supply their own warehouse validation fixtures. Stub only
// the new shared-lock query and let the real lock helpers exercise every other row.
export function mockWarehouseLockQueries() {
  const helpers: typeof import('../inventory-lock.helper') = jest.requireActual('../inventory-lock.helper');

  function withExistingWarehouses(manager: EntityManager): EntityManager {
    return {
      getRepository(entity: Parameters<EntityManager['getRepository']>[0]) {
        if (entity !== Warehouse) return manager.getRepository(entity);
        let codes: string[] = [];
        return {
          createQueryBuilder: () => ({
            select() { return this; },
            where(_condition: string, params: { codes: string[] }) {
              codes = params.codes;
              return this;
            },
            orderBy() { return this; },
            setLock() { return this; },
            async getMany() { return codes.map((code, index) => ({ id: index + 1, code })); },
          }),
        };
      },
    } as unknown as EntityManager;
  }

  return {
    ...helpers,
    lockWarehousesShared: (codes: string[], manager: EntityManager) =>
      helpers.lockWarehousesShared(codes, withExistingWarehouses(manager)),
    lockStocksInOrder: (targets: import('../inventory-lock.helper').StockLockTarget[], manager: EntityManager) =>
      helpers.lockStocksInOrder(targets, withExistingWarehouses(manager)),
  };
}
