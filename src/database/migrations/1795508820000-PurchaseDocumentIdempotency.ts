import { MigrationInterface, QueryRunner } from 'typeorm';

export class PurchaseDocumentIdempotency1795508820000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "goods_receipts"
        ADD COLUMN "client_request_id" varchar(64),
        ADD COLUMN "client_request_fingerprint" varchar(64)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_goods_receipts_client_request_id"
      ON "goods_receipts" ("client_request_id")
      WHERE "client_request_id" IS NOT NULL
    `);
    await queryRunner.query(`
      ALTER TABLE "purchase_returns" ADD COLUMN "client_request_fingerprint" varchar(64)
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "purchase_returns" DROP COLUMN "client_request_fingerprint"`);
    await queryRunner.query(`DROP INDEX "UQ_goods_receipts_client_request_id"`);
    await queryRunner.query(`
      ALTER TABLE "goods_receipts"
        DROP COLUMN "client_request_fingerprint",
        DROP COLUMN "client_request_id"
    `);
  }
}
