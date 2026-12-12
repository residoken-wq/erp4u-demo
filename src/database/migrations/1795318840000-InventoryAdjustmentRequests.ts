import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phiếu đề nghị điều chỉnh tồn chờ duyệt (cài đặt INVENTORY_ADJUSTMENT_REQUIRE_APPROVAL,
 * mặc định tắt). Khi tắt, luồng điều chỉnh tồn giữ nguyên như cũ.
 */
export class InventoryAdjustmentRequests1795318840000 implements MigrationInterface {
  name = 'InventoryAdjustmentRequests1795318840000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "inventory_adjustment_requests" ("id" SERIAL NOT NULL, "code" character varying(40) NOT NULL, "adjust_type" character varying(10) NOT NULL, "item_type" character varying(16) NOT NULL, "item_id" integer NOT NULL, "warehouse_code" character varying(50) NOT NULL, "quantity" numeric(15,2) NOT NULL, "reason" text NOT NULL, "ref" character varying(100), "note" text, "status" character varying(16) NOT NULL DEFAULT 'PENDING', "requested_by_user_id" integer, "requested_by" character varying(150), "decided_by_user_id" integer, "decided_by" character varying(150), "decided_at" TIMESTAMP, "decision_note" text, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_inventory_adjustment_requests_code" UNIQUE ("code"), CONSTRAINT "CHK_inventory_adjustment_requests_type" CHECK ("adjust_type" IN ('IMPORT', 'EXPORT')), CONSTRAINT "CHK_inventory_adjustment_requests_status" CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED')), CONSTRAINT "PK_inventory_adjustment_requests_id" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_inventory_adjustment_requests_status" ON "inventory_adjustment_requests" ("status")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_inventory_adjustment_requests_status"`);
    await queryRunner.query(`DROP TABLE "inventory_adjustment_requests"`);
  }
}
