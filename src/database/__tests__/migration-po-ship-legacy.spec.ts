import { DataSource, QueryRunner, Table } from 'typeorm';
import { PostgresQueryRunner } from 'typeorm/driver/postgres/PostgresQueryRunner';
import { ENTITIES } from '../entities';
import { RemoveReceiptShippingFromPoDebt1796068820000 } from '../migrations/1796068820000-RemoveReceiptShippingFromPoDebt';

describe('Migration 1796068820000 (RemoveReceiptShippingFromPoDebt)', () => {
  it('matches TypeORM Postgres DDL parity for po_ship_legacy_backup', async () => {
    const ds = new DataSource({ type: 'postgres', entities: ENTITIES });
    await (ds as any).buildMetadatas();

    const expectedSqls: string[] = [];
    const schemaQr = new PostgresQueryRunner(ds.driver as any, 'master');
    (schemaQr as any).query = async (sql: string) => {
      if (String(sql).includes('current_schema()')) {
        return [{ current_schema: 'public' }];
      }
      expectedSqls.push(sql.replace(/\s+/g, ' ').trim());
      return [];
    };

    const meta = ds.getMetadata('po_ship_legacy_backup');
    const table = Table.create(meta, ds.driver);
    await schemaQr.createTable(table, false, true, true);

    const migration = new RemoveReceiptShippingFromPoDebt1796068820000();
    const upQueries: string[] = [];
    await migration.up({
      query: async (sql: string) => {
        upQueries.push(sql.replace(/\s+/g, ' ').trim());
        return [];
      },
    } as unknown as QueryRunner);

    expect(expectedSqls).toHaveLength(1);
    expect(upQueries[0].replace('CREATE TABLE IF NOT EXISTS ', 'CREATE TABLE ')).toEqual(expectedSqls[0]);
  });

  it('creates backup, updates receipts/POs/pooled parents/suppliers in order with safety guards, and restores on down', async () => {
    const migration = new RemoveReceiptShippingFromPoDebt1796068820000();
    const upQueries: string[] = [];
    await migration.up({
      query: async (sql: string) => {
        upQueries.push(sql.replace(/\s+/g, ' ').trim());
        return [];
      },
    } as unknown as QueryRunner);

    expect(upQueries).toHaveLength(6);

    // 0: backup table creation
    expect(upQueries[0]).toContain('CREATE TABLE IF NOT EXISTS "po_ship_legacy_backup"');
    expect(upQueries[0]).toContain('CONSTRAINT "UQ_po_ship_legacy_backup_target" UNIQUE ("table_name", "record_id", "column_name")');
    expect(upQueries[0]).toContain('CONSTRAINT "PK_po_ship_legacy_backup_id" PRIMARY KEY ("id")');

    // 1: idempotency guard
    expect(upQueries[1]).toBe('SELECT 1 FROM "po_ship_legacy_backup" LIMIT 1');

    // 2: goods_receipts.payable_amount
    expect(upQueries[2]).toContain('FROM "goods_receipts" gr');
    expect(upQueries[2]).toContain(`gr."status" = 'COMPLETED'`);
    expect(upQueries[2]).toContain('ROUND(COALESCE(gr."shipping_fee", 0)) > 0');
    expect(upQueries[2]).toContain('ROUND(COALESCE(gr."shipping_fee", 0)) AS shipping_delta');
    expect(upQueries[2]).toContain('gr."po_id" IS NOT NULL');
    expect(upQueries[2]).toContain('gr."payable_amount" IS NOT NULL');
    expect(upQueries[2]).toContain('GREATEST(0,');
    expect(upQueries[2]).toContain('UPDATE "goods_receipts" gr');
    expect(upQueries[2]).toContain('b."skipped" = false');

    // 3: purchase_orders.total_amount
    expect(upQueries[3]).toContain('SUM(ROUND(COALESCE(gr."shipping_fee", 0))) AS ship_sum');
    expect(upQueries[3]).toContain(`gr."status" = 'COMPLETED'`);
    expect(upQueries[3]).toContain('ROUND(COALESCE(gr."shipping_fee", 0)) > 0');
    expect(upQueries[3]).toContain('gr."po_id" IS NOT NULL');
    expect(upQueries[3]).toContain('GREATEST(0,');
    expect(upQueries[3]).toContain('UPDATE "purchase_orders" po');
    expect(upQueries[3]).toContain('b."skipped" = false');

    // 4: pooled parent POs delta-based subtraction (children's actual subtracted shipping_delta)
    expect(upQueries[4]).toContain('SUM(b."shipping_delta") AS parent_delta');
    expect(upQueries[4]).toContain('b."skipped" = false');
    expect(upQueries[4]).toContain('b."shipping_delta" > 0');
    expect(upQueries[4]).toContain('po."parent_po_id" IS NOT NULL');
    expect(upQueries[4]).toContain(`po."status" <> 'CANCELLED'`);
    expect(upQueries[4]).toContain('pt.old_value - pt.shipping_delta');
    expect(upQueries[4]).not.toContain('recomputed_total');
    expect(upQueries[4]).toContain('ON CONFLICT ("table_name", "record_id", "column_name") DO UPDATE');
    expect(upQueries[4]).toContain('UPDATE "purchase_orders" po');

    // 5: suppliers.debt
    expect(upQueries[5]).toContain('SUM(ROUND(COALESCE(gr."shipping_fee", 0))) AS ship_sum');
    expect(upQueries[5]).toContain('INNER JOIN "purchase_orders" po ON po."id" = gr."po_id"');
    expect(upQueries[5]).toContain('LEFT JOIN "po_ship_legacy_backup" grb');
    expect(upQueries[5]).toContain('po."supplier_id" IS NOT NULL');
    expect(upQueries[5]).toContain('gr."payable_amount" IS NULL OR COALESCE(grb."old_value", gr."payable_amount") > 0');
    expect(upQueries[5]).toContain('GREATEST(0,');
    expect(upQueries[5]).toContain('UPDATE "suppliers" s');
    expect(upQueries[5]).toContain('b."skipped" = false');

    // Must not touch vat_basis or stock cost
    for (const q of upQueries) {
      expect(q).not.toContain('vat_basis');
      expect(q).not.toContain('cost_price');
      expect(q).not.toContain('stock_history');
    }

    // down(): restore by adding shipping_delta (skipped = false) then drop backup table
    const downQueries: string[] = [];
    await migration.down({
      query: async (sql: string) => {
        downQueries.push(sql.replace(/\s+/g, ' ').trim());
        return [];
      },
    } as unknown as QueryRunner);

    expect(downQueries).toHaveLength(4);
    expect(downQueries[0]).toContain('UPDATE "goods_receipts" gr SET "payable_amount" = COALESCE(gr."payable_amount", 0) + b."shipping_delta"');
    expect(downQueries[0]).toContain('b."skipped" = false');
    expect(downQueries[1]).toContain('UPDATE "purchase_orders" po SET "total_amount" = COALESCE(po."total_amount", 0) + b."shipping_delta"');
    expect(downQueries[1]).toContain('b."skipped" = false');
    expect(downQueries[2]).toContain('UPDATE "suppliers" s SET "debt" = COALESCE(s."debt", 0) + b."shipping_delta"');
    expect(downQueries[2]).toContain('b."skipped" = false');
    expect(downQueries[3]).toBe('DROP TABLE IF EXISTS "po_ship_legacy_backup"');
  });

  it('is idempotent when backup table already has rows', async () => {
    const migration = new RemoveReceiptShippingFromPoDebt1796068820000();
    const upQueries: string[] = [];
    await migration.up({
      query: async (sql: string) => {
        const normalized = sql.replace(/\s+/g, ' ').trim();
        upQueries.push(normalized);
        if (normalized.startsWith('SELECT 1 FROM "po_ship_legacy_backup"')) {
          return [{ '?column?': 1 }];
        }
        return [];
      },
    } as unknown as QueryRunner);

    expect(upQueries).toHaveLength(2);
    expect(upQueries[0]).toContain('CREATE TABLE IF NOT EXISTS "po_ship_legacy_backup"');
    expect(upQueries[1]).toBe('SELECT 1 FROM "po_ship_legacy_backup" LIMIT 1');
  });
});
