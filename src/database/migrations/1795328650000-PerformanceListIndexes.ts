import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds composite and lookup indexes for heavy list, filter, join, and cron queries.
 *
 * Note on CONCURRENTLY / transaction = false:
 * TypeORM 0.3.17 defaults `migrationsTransactionMode` to `'all'` in DataSource.runMigrations()
 * and MigrationRunCommand (`src/database/data-source.ts`, `src/erp4u-core.module.ts`, and
 * tenant-scoped integration runners). Under `'all'`, MigrationExecutor rejects any migration
 * setting `transaction = false` with `ForbiddenTransactionModeOverrideError`, and PostgreSQL
 * forbids `CREATE INDEX CONCURRENTLY` inside a transaction block.
 * Therefore this migration uses idempotent `CREATE INDEX IF NOT EXISTS` with unqualified
 * identifiers so it executes cleanly via `search_path` for both default and tenant schemas.
 */
export class PerformanceListIndexes1795328650000 implements MigrationInterface {
  name = 'PerformanceListIndexes1795328650000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_sales_orders_status_order_date" ON "sales_orders" ("status", "order_date")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_sales_orders_customer_id" ON "sales_orders" ("customer_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_sales_deliveries_order_id_created_at" ON "sales_deliveries" ("order_id", "created_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_purchase_orders_pfo_id" ON "purchase_orders" ("pfo_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_stock_history_created_at" ON "stock_history" ("created_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_stock_history_reference_code_type" ON "stock_history" ("reference_code", "type", "item_type")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_transactions_status_date" ON "transactions" ("status", "date")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_transactions_reference_code" ON "transactions" ("reference_code")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_production_orders_pfo_id" ON "production_orders" ("pfo_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_customers_type_created_at" ON "customers" ("type", "created_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_tasks_is_reminded_due_date_status" ON "tasks" ("is_reminded", "due_date", "status")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_rbac_access_logs_decision_created_at" ON "rbac_access_logs" ("decision", "created_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_rbac_access_logs_decision_created_at"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_tasks_is_reminded_due_date_status"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_customers_type_created_at"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_production_orders_pfo_id"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_transactions_reference_code"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_transactions_status_date"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_stock_history_reference_code_type"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_stock_history_created_at"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_purchase_orders_pfo_id"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_sales_deliveries_order_id_created_at"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_sales_orders_customer_id"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_sales_orders_status_order_date"`,
    );
  }
}
