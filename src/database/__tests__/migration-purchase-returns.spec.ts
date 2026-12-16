import { DataSource, Table, TableForeignKey } from 'typeorm';
import { PostgresQueryRunner } from 'typeorm/driver/postgres/PostgresQueryRunner';
import { ENTITIES } from '../entities';
import { PurchaseReturnValuation1795318460000 } from '../migrations/1795318460000-PurchaseReturnValuation';
import { PurchaseReturns1795318040000 } from '../migrations/1795318040000-PurchaseReturns';
import { BackfillPurchaseVatBasis1795388820000 } from '../migrations/1795388820000-BackfillPurchaseVatBasis';
import { PurchaseReturnSettleRequestKey1795598820000 } from '../migrations/1795598820000-PurchaseReturnSettleRequestKey';

describe('Migration 1795318040000 (PurchaseReturns)', () => {
  it.each(['PRE_VAT', 'POST_VAT'])('uses %s for NULL VAT snapshots across purchase documents', async (basis) => {
    const query = jest.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce([{ basis }]);
    await new BackfillPurchaseVatBasis1795388820000().up({ query } as any);
    expect(query.mock.calls[1][0]).toContain("THEN 'PRE_VAT' ELSE 'POST_VAT'");
    expect(query.mock.calls.slice(2)).toEqual(
      ['purchase_orders', 'goods_receipts', 'purchase_returns'].map((table) => [
        `UPDATE "${table}" SET "vat_basis" = $1 WHERE "vat_basis" IS NULL`,
        [basis],
      ]),
    );
  });

  it('adds and reverses nullable valuation snapshot columns separately', async () => {
    const queries: string[] = [];
    const runner = { query: async (sql: string) => { queries.push(sql); } };
    const migration = new PurchaseReturnValuation1795318460000();
    await migration.up(runner as any);
    await migration.down(runner as any);
    expect(queries).toEqual([
      'ALTER TABLE goods_receipt_items ADD COLUMN return_snapshot jsonb',
      'ALTER TABLE purchase_return_items ADD COLUMN source_vat_rate numeric(8,4), ADD COLUMN valuation_document text',
      'ALTER TABLE purchase_return_items DROP COLUMN valuation_document, DROP COLUMN source_vat_rate',
      'ALTER TABLE goods_receipt_items DROP COLUMN return_snapshot',
    ]);
  });

  it('adds and reverts settle_request_key on purchase_returns in 1795598820000', async () => {
    const queries: string[] = [];
    const runner = { query: async (sql: string) => { queries.push(sql.replace(/\s+/g, ' ').trim()); } };
    const migration = new PurchaseReturnSettleRequestKey1795598820000();
    await migration.up(runner as any);
    await migration.down(runner as any);
    expect(queries).toEqual([
      'ALTER TABLE "purchase_returns" ADD COLUMN "settle_request_key" character varying(160)',
      'CREATE UNIQUE INDEX "UQ_purchase_returns_settle_request_key" ON "purchase_returns" ("settle_request_key") WHERE "settle_request_key" IS NOT NULL',
      'DROP INDEX "UQ_purchase_returns_settle_request_key"',
      'ALTER TABLE "purchase_returns" DROP COLUMN "settle_request_key"',
    ]);
  });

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
      if (tableName === 'purchase_returns') {
        // vat_basis thêm ở 1795318820000; client_request_fingerprint thêm ở 1795508820000; settle_request_key thêm ở 1795598820000;
        // settle_request_fingerprint thêm ở 1795728820000
        table.columns = table.columns.filter(column => !['vat_basis', 'client_request_fingerprint', 'settle_request_key', 'settle_request_fingerprint'].includes(column.name));
        table.indices = table.indices.filter(index => index.name !== 'UQ_purchase_returns_settle_request_key');
      }
      if (tableName === 'purchase_return_items') {
        table.columns = table.columns.filter(column => !['source_vat_rate', 'valuation_document'].includes(column.name));
      }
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
