import { MigrationInterface, QueryRunner } from 'typeorm';

const indexes = [
  ['IDX_sales_order_items_order_id_position', 'sales_order_items', '("order_id", "position")'],
  ['IDX_sales_deliveries_tracking_code', 'sales_deliveries', '("tracking_code")'],
  // Migration only: TypeORM cannot describe the expression used by matchOrderAllocation.
  ['IDX_transactions_allocations_ref_code', 'transactions', "USING gin (jsonb_path_query_array(allocations, '$[*].refCode'))"],
] as const;

// TypeORM runs this migration in a transaction, where PostgreSQL disallows
// CREATE INDEX CONCURRENTLY. The runner selects the schema via search_path.
export class OrderLookupIndexes1796118820000 implements MigrationInterface {
  name = 'OrderLookupIndexes1796118820000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`SET LOCAL lock_timeout = '5s'`);
    const schema = await this.getSchemaIdentifier(queryRunner);

    for (const [name, table, definition] of indexes) {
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
        `CREATE INDEX IF NOT EXISTS "${name}" ON ${qualifiedTable} ${definition}`,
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
      throw new Error('Cannot run OrderLookupIndexes without a current schema');
    }

    return schema;
  }
}
