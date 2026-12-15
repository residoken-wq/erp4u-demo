import { MigrationInterface, QueryRunner } from 'typeorm';

export class PurchaseReturnSettleRequestKey1795598820000 implements MigrationInterface {
  name = 'PurchaseReturnSettleRequestKey1795598820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "purchase_returns"
        ADD COLUMN "settle_request_key" character varying(160)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_purchase_returns_settle_request_key"
      ON "purchase_returns" ("settle_request_key")
      WHERE "settle_request_key" IS NOT NULL
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX "UQ_purchase_returns_settle_request_key"
    `);
    await queryRunner.query(`
      ALTER TABLE "purchase_returns"
        DROP COLUMN "settle_request_key"
    `);
  }
}
