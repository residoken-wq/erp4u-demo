import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phiếu điều chỉnh tồn chờ duyệt: lưu tồn lúc lập phiếu và khoá idempotency
 * (client_request_id + fingerprint) để gửi lại không tạo phiếu trùng.
 */
export class InventoryAdjustmentRequestIdempotency1795398820000 implements MigrationInterface {
  name = 'InventoryAdjustmentRequestIdempotency1795398820000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "inventory_adjustment_requests" ` +
        `ADD COLUMN IF NOT EXISTS "stock_at_request" numeric(15,2), ` +
        `ADD COLUMN IF NOT EXISTS "client_request_id" character varying(64), ` +
        `ADD COLUMN IF NOT EXISTS "client_request_fingerprint" character varying(64)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_inventory_adjustment_requests_client_request_id" ` +
        `ON "inventory_adjustment_requests" ("client_request_id") ` +
        `WHERE "client_request_id" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_inventory_adjustment_requests_client_request_id"`);
    await queryRunner.query(
      `ALTER TABLE "inventory_adjustment_requests" ` +
        `DROP COLUMN IF EXISTS "client_request_fingerprint", ` +
        `DROP COLUMN IF EXISTS "client_request_id", ` +
        `DROP COLUMN IF EXISTS "stock_at_request"`,
    );
  }
}
