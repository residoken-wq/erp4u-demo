import { MigrationInterface, QueryRunner } from 'typeorm';

const tables = ['customers', 'sales_orders'] as const;

export class SalesOwnerScopeIndexes1795338650000 implements MigrationInterface {
  name = 'SalesOwnerScopeIndexes1795338650000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const [{ schema }] = await queryRunner.query(
      'SELECT pg_catalog.quote_ident(current_schema()) AS schema',
    );
    for (const table of tables) {
      await queryRunner.query(
        `CREATE INDEX IF NOT EXISTS "IDX_${table}_assigned_to_id" ON ${schema}."${table}" ("assigned_to_id")`,
      );
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const [{ schema }] = await queryRunner.query(
      'SELECT pg_catalog.quote_ident(current_schema()) AS schema',
    );
    for (const table of tables) {
      await queryRunner.query(`DROP INDEX IF EXISTS ${schema}."IDX_${table}_assigned_to_id"`);
    }
  }
}
