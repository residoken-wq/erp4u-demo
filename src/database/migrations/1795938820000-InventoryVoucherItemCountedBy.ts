import { MigrationInterface, QueryRunner } from 'typeorm';

export class InventoryVoucherItemCountedBy1795938820000 implements MigrationInterface {
  name = 'InventoryVoucherItemCountedBy1795938820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "inventory_voucher_items" ` +
        `ADD COLUMN IF NOT EXISTS "counted_by_id" integer, ` +
        `ADD COLUMN IF NOT EXISTS "counted_by" character varying`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "inventory_voucher_items" ` +
        `DROP COLUMN IF EXISTS "counted_by", ` +
        `DROP COLUMN IF EXISTS "counted_by_id"`,
    );
  }
}
