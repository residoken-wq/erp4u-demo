import { QueryRunner } from 'typeorm';
import { ProductRoutingsUnique1796038820000 } from '../migrations/1796038820000-ProductRoutingsUnique';

it('removes higher routing IDs for the same pair before indexing and only drops the index on rollback', async () => {
  const query = jest.fn();
  const runner = { query } as unknown as QueryRunner;
  const migration = new ProductRoutingsUnique1796038820000();
  await migration.up(runner);

  const cleanup = query.mock.calls[0][0];
  expect(cleanup).toContain('DELETE FROM "product_routings"');
  expect(cleanup).toContain('duplicate."product_id" = earlier."product_id"');
  expect(cleanup).toContain('duplicate."process_id" = earlier."process_id"');
  expect(cleanup).toContain('duplicate."id" > earlier."id"');
  expect(query).toHaveBeenNthCalledWith(2,
    'CREATE UNIQUE INDEX "UQ_product_routings_product_process" ON "product_routings" ("product_id", "process_id")',
  );

  query.mockClear();
  await migration.down(runner);
  expect(query).toHaveBeenCalledTimes(1);
  expect(query).toHaveBeenCalledWith('DROP INDEX "UQ_product_routings_product_process"');
});
