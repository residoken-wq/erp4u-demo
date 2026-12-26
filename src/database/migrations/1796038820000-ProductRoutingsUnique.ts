import { MigrationInterface, QueryRunner } from 'typeorm';

export class ProductRoutingsUnique1796038820000 implements MigrationInterface {
  name = 'ProductRoutingsUnique1796038820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    // No inbound foreign keys. Equality preserves incomplete steps with NULL IDs.
    await queryRunner.query(`
      DELETE FROM "product_routings" AS duplicate
      USING "product_routings" AS earlier
      WHERE duplicate."product_id" = earlier."product_id"
        AND duplicate."process_id" = earlier."process_id"
        AND duplicate."id" > earlier."id"
    `);
    await queryRunner.query(
      'CREATE UNIQUE INDEX "UQ_product_routings_product_process" ON "product_routings" ("product_id", "process_id")',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // Dropping the index cannot restore merged rows.
    await queryRunner.query('DROP INDEX "UQ_product_routings_product_process"');
  }
}
