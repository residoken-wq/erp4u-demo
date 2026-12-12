import { MigrationInterface, QueryRunner } from 'typeorm';

const indexes = [
  ['IDX_sales_orders_status_order_date', 'sales_orders', '"status", "order_date"'],
  ['IDX_sales_orders_customer_id', 'sales_orders', '"customer_id"'],
  ['IDX_sales_deliveries_order_id_created_at', 'sales_deliveries', '"order_id", "created_at"'],
  ['IDX_purchase_orders_pfo_id', 'purchase_orders', '"pfo_id"'],
  ['IDX_stock_history_created_at', 'stock_history', '"created_at"'],
  ['IDX_stock_history_reference_code_type', 'stock_history', '"reference_code", "type", "item_type"'],
  ['IDX_transactions_status_date', 'transactions', '"status", "date"'],
  ['IDX_transactions_reference_code', 'transactions', '"reference_code"'],
  ['IDX_production_orders_pfo_id', 'production_orders', '"pfo_id"'],
  ['IDX_customers_type_created_at', 'customers', '"type", "created_at"'],
  ['IDX_tasks_is_reminded_due_date_status', 'tasks', '"is_reminded", "due_date", "status"'],
  ['IDX_rbac_access_logs_decision_created_at', 'rbac_access_logs', '"decision", "created_at"'],
] as const;

// TypeORM runs this migration in a transaction, where PostgreSQL disallows
// CREATE INDEX CONCURRENTLY. The runner selects the schema via search_path.
export class PerformanceListIndexes1795328650000 implements MigrationInterface {
  name = 'PerformanceListIndexes1795328650000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`SET LOCAL lock_timeout = '5s'`);
    const schema = await this.getSchemaIdentifier(queryRunner);

    for (const [name, table, columns] of indexes) {
      const qualifiedTable = `${schema}."${table}"`;
      const [{ exists }] = await queryRunner.query(
        `SELECT EXISTS (
          SELECT 1 FROM pg_catalog.pg_class
          WHERE oid = pg_catalog.to_regclass($1) AND relkind IN ('r', 'p')
        ) AS exists`,
        [qualifiedTable],
      );
      if (!exists) {
        throw new Error(`Missing table ${qualifiedTable} required for index "${name}"`);
      }

      await queryRunner.query(
        `CREATE INDEX IF NOT EXISTS "${name}" ON ${qualifiedTable} (${columns})`,
      );
    }
    // Các migration chạy chung một transaction: trả lock_timeout về mặc định cho migration sau.
    await queryRunner.query(`SET LOCAL lock_timeout TO DEFAULT`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`SET LOCAL lock_timeout = '5s'`);
    const schema = await this.getSchemaIdentifier(queryRunner);

    for (const [name] of [...indexes].reverse()) {
      await queryRunner.query(`DROP INDEX IF EXISTS ${schema}."${name}"`);
    }
    await queryRunner.query(`SET LOCAL lock_timeout TO DEFAULT`);
  }

  private async getSchemaIdentifier(queryRunner: QueryRunner): Promise<string> {
    const [{ schema }] = await queryRunner.query(
      'SELECT pg_catalog.quote_ident(current_schema()) AS schema',
    );
    if (schema === null) {
      throw new Error('Cannot run PerformanceListIndexes without a current schema');
    }

    return schema;
  }
}
