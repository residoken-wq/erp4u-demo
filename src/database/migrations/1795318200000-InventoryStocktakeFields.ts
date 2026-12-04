import { MigrationInterface, QueryRunner } from 'typeorm';

export class InventoryStocktakeFields1795318200000 implements MigrationInterface {
  name = 'InventoryStocktakeFields1795318200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "inventory_vouchers" ` +
        `ADD COLUMN IF NOT EXISTS "scope_type" character varying(24), ` +
        `ADD COLUMN IF NOT EXISTS "scope_category" character varying(150), ` +
        `ADD COLUMN IF NOT EXISTS "snapshot_at" TIMESTAMP, ` +
        `ADD COLUMN IF NOT EXISTS "counted_by" character varying, ` +
        `ADD COLUMN IF NOT EXISTS "counted_by_id" integer, ` +
        `ADD COLUMN IF NOT EXISTS "counted_at" TIMESTAMP`,
    );

    await queryRunner.query(
      `ALTER TABLE "inventory_voucher_items" ` +
        `ADD COLUMN IF NOT EXISTS "snapshot_history_id" integer`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "inventory_voucher_items" DROP COLUMN IF EXISTS "snapshot_history_id"`,
    );

    await queryRunner.query(
      `ALTER TABLE "inventory_vouchers" ` +
        `DROP COLUMN IF EXISTS "counted_at", ` +
        `DROP COLUMN IF EXISTS "counted_by_id", ` +
        `DROP COLUMN IF EXISTS "counted_by", ` +
        `DROP COLUMN IF EXISTS "snapshot_at", ` +
        `DROP COLUMN IF EXISTS "scope_category", ` +
        `DROP COLUMN IF EXISTS "scope_type"`,
    );
  }
}
