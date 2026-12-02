import { DataSource, Table, TableForeignKey } from 'typeorm';
import { PostgresQueryRunner } from 'typeorm/driver/postgres/PostgresQueryRunner';
import { ENTITIES } from '../entities';
import { PurchaseReturns1795318040000 } from '../migrations/1795318040000-PurchaseReturns';

describe('Migration 1795318040000 (PurchaseReturns)', () => {
  it('matches TypeORM Postgres DDL parity for purchase_returns and purchase_return_items and reverts cleanly', async () => {
    const ds = new DataSource({
      type: 'postgres',
      entities: ENTITIES,
    });
    await (ds as any).buildMetadatas();

    const expectedSqls: string[] = [];
    const schemaQr = new PostgresQueryRunner(ds.driver as any, 'master');
    (schemaQr as any).query = async (q: string) => {
      if (String(q).includes('current_schema()')) {
        return [{ current_schema: 'public' }];
      }
      expectedSqls.push(q.trim());
      return [];
    };

    const targetTables = ['purchase_returns', 'purchase_return_items'];
    for (const tableName of targetTables) {
      const meta = ds.getMetadata(tableName);
      const table = Table.create(meta, ds.driver);
      await schemaQr.createTable(table, false, true, true);
    }
    for (const tableName of targetTables) {
      const meta = ds.getMetadata(tableName);
      const table = Table.create(meta, ds.driver);
      for (const fk of meta.foreignKeys) {
        await schemaQr.createForeignKey(table, TableForeignKey.create(fk, ds.driver));
      }
    }

    const migration = new PurchaseReturns1795318040000();
    const upQueries: string[] = [];
    const downQueries: string[] = [];

    await migration.up({
      query: async (q: string) => {
        upQueries.push(q.trim());
        return [];
      },
    } as any);

    expect(
      upQueries.some((q) =>
        q.includes(`ALTER TYPE "supplier_transactions_type_enum" ADD VALUE IF NOT EXISTS 'RETURN_NPL'`),
      ),
    ).toBe(true);

    const tableDdlQueries = upQueries.filter(
      (q) => !q.startsWith('ALTER TYPE'),
    );
    expect(tableDdlQueries).toEqual(expectedSqls);

    await migration.down({
      query: async (q: string) => {
        downQueries.push(q.trim());
        return [];
      },
    } as any);

    expect(downQueries.some((q) => q.includes('DROP TABLE "purchase_return_items"'))).toBe(true);
    expect(downQueries.some((q) => q.includes('DROP TABLE "purchase_returns"'))).toBe(true);
  });
});
