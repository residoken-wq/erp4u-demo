import { QueryRunner } from 'typeorm';
import { ProductRoutingsUnique1796138820000 } from '../migrations/1796138820000-ProductRoutingsUnique';

it('keeps the newest routing ID for the same pair before indexing and only drops the index on rollback', async () => {
  const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  const query = jest.fn().mockResolvedValueOnce([{ sku: 'SP-TEST-01' }, { sku: 'SP-TEST-01' }]);
  const runner = { query } as unknown as QueryRunner;
  const migration = new ProductRoutingsUnique1796138820000();
  await migration.up(runner);

  expect(log.mock.calls[0][0]).toMatch(/giá vốn: SP-TEST-01$/);
  log.mockRestore();
  const cleanup = query.mock.calls[1][0];
  expect(cleanup).toContain('DELETE FROM "product_routings"');
  expect(cleanup).toContain('duplicate."product_id" = newer."product_id"');
  expect(cleanup).toContain('duplicate."process_id" = newer."process_id"');
  expect(cleanup).toContain('duplicate."id" < newer."id"');
  expect(query).toHaveBeenNthCalledWith(3,
    'CREATE UNIQUE INDEX "UQ_product_routings_product_process" ON "product_routings" ("product_id", "process_id")',
  );

  query.mockClear();
  await migration.down(runner);
  expect(query).toHaveBeenCalledTimes(1);
  expect(query).toHaveBeenCalledWith('DROP INDEX "UQ_product_routings_product_process"');
});
