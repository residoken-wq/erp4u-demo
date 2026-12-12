import { MigrationInterface, QueryRunner } from 'typeorm';

export class StockHistoryClientRequestId1795328730000 implements MigrationInterface {
  name = 'StockHistoryClientRequestId1795328730000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "stock_history" ` +
        `ADD COLUMN IF NOT EXISTS "client_request_id" character varying(64), ` +
        `ADD COLUMN IF NOT EXISTS "client_request_fingerprint" character varying(64)`,
    );

    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_stock_history_client_request_id" ` +
        `ON "stock_history" ("client_request_id") ` +
        `WHERE "client_request_id" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "UQ_stock_history_client_request_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "stock_history" ` +
        `DROP COLUMN IF EXISTS "client_request_fingerprint", ` +
        `DROP COLUMN IF EXISTS "client_request_id"`,
    );
  }
}
