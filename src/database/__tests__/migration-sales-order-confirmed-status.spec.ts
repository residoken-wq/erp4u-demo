import { DataSource, QueryRunner } from 'typeorm';
import { ENTITIES } from '../entities';
import { SalesOrderStatus } from '../../sales/sales-order.entity';
import { SalesOrderConfirmedStatus1796048820000 } from '../migrations/1796048820000-SalesOrderConfirmedStatus';

describe('Migration 1796048820000 (SalesOrderConfirmedStatus)', () => {
  it('places SO_CONFIRMED immediately after SO_PENDING in SalesOrderStatus entity enum', async () => {
    const ds = new DataSource({ type: 'postgres', entities: ENTITIES });
    await (ds as any).buildMetadatas();

    const statusCol = ds.getMetadata('sales_orders').columns.find((c) => c.databaseName === 'status');
    expect(statusCol).toBeDefined();
    expect(statusCol?.default).toBe(SalesOrderStatus.QUOTATION);
    expect(Object.values(SalesOrderStatus)).toEqual([
      'QUOTATION',
      'SO_PENDING',
      'SO_CONFIRMED',
      'SAMPLE_APPROVED',
      'DEPOSITED',
      'IN_PRODUCTION',
      'PLANNED',
      'PARTIAL_DELIVERY',
      'DELIVERED',
      'COMPLETED',
      'CANCELLED',
    ]);
  });

  it('recreates sales_orders_status_enum safely and backfills confirmed pending orders on up, and reverts cleanly on down', async () => {
    const migration = new SalesOrderConfirmedStatus1796048820000();
    const upQueries: string[] = [];
    const downQueries: string[] = [];

    await migration.up({
      query: async (sql: string) => {
        upQueries.push(sql.trim());
        return [];
      },
    } as unknown as QueryRunner);

    expect(upQueries).toEqual([
      'ALTER TYPE "sales_orders_status_enum" RENAME TO "sales_orders_status_enum_old"',
      `CREATE TYPE "sales_orders_status_enum" AS ENUM('QUOTATION', 'SO_PENDING', 'SO_CONFIRMED', 'SAMPLE_APPROVED', 'DEPOSITED', 'IN_PRODUCTION', 'PLANNED', 'PARTIAL_DELIVERY', 'DELIVERED', 'COMPLETED', 'CANCELLED')`,
      'ALTER TABLE "sales_orders" ALTER COLUMN "status" DROP DEFAULT',
      'ALTER TABLE "sales_orders" ALTER COLUMN "status" TYPE "sales_orders_status_enum" USING "status"::text::"sales_orders_status_enum"',
      `ALTER TABLE "sales_orders" ALTER COLUMN "status" SET DEFAULT 'QUOTATION'`,
      'DROP TYPE "sales_orders_status_enum_old"',
      `UPDATE "sales_orders" SET "status" = 'SO_CONFIRMED' WHERE "status" = 'SO_PENDING' AND "confirmed_at" IS NOT NULL`,
    ]);

    await migration.down({
      query: async (sql: string) => {
        downQueries.push(sql.trim());
        return [];
      },
    } as unknown as QueryRunner);

    expect(downQueries).toEqual([
      `UPDATE "sales_orders" SET "status" = 'SO_PENDING' WHERE "status" = 'SO_CONFIRMED'`,
      'ALTER TYPE "sales_orders_status_enum" RENAME TO "sales_orders_status_enum_old"',
      `CREATE TYPE "sales_orders_status_enum" AS ENUM('QUOTATION', 'SO_PENDING', 'SAMPLE_APPROVED', 'DEPOSITED', 'IN_PRODUCTION', 'PLANNED', 'PARTIAL_DELIVERY', 'DELIVERED', 'COMPLETED', 'CANCELLED')`,
      'ALTER TABLE "sales_orders" ALTER COLUMN "status" DROP DEFAULT',
      'ALTER TABLE "sales_orders" ALTER COLUMN "status" TYPE "sales_orders_status_enum" USING "status"::text::"sales_orders_status_enum"',
      `ALTER TABLE "sales_orders" ALTER COLUMN "status" SET DEFAULT 'QUOTATION'`,
      'DROP TYPE "sales_orders_status_enum_old"',
    ]);
  });
});
