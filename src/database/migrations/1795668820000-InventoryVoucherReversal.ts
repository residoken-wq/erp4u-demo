import { MigrationInterface, QueryRunner } from 'typeorm';

export class InventoryVoucherReversal1795668820000 implements MigrationInterface {
  name = 'InventoryVoucherReversal1795668820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "inventory_vouchers"
        DROP CONSTRAINT "CHK_inventory_vouchers_type"
    `);
    await queryRunner.query(`
      ALTER TABLE "inventory_vouchers"
        ADD "reversal_of_id" integer,
        ADD "is_reversed" boolean NOT NULL DEFAULT false,
        ADD "reversed_by" character varying,
        ADD "reversed_by_id" integer,
        ADD "reversed_at" TIMESTAMP,
        ADD "reversal_reason" text
    `);
    await queryRunner.query(`
      ALTER TABLE "inventory_vouchers"
        ADD CONSTRAINT "UQ_inventory_vouchers_reversal_of_id" UNIQUE ("reversal_of_id"),
        ADD CONSTRAINT "CHK_inventory_vouchers_type" CHECK ("voucher_type" IN ('OPENING', 'COUNT', 'COUNT_REVERSAL')),
        ADD CONSTRAINT "FK_inventory_vouchers_reversal_of" FOREIGN KEY ("reversal_of_id") REFERENCES "inventory_vouchers"("id") ON DELETE RESTRICT ON UPDATE CASCADE
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "inventory_vouchers"
        DROP CONSTRAINT "FK_inventory_vouchers_reversal_of",
        DROP CONSTRAINT "CHK_inventory_vouchers_type",
        DROP CONSTRAINT "UQ_inventory_vouchers_reversal_of_id"
    `);
    await queryRunner.query(`
      ALTER TABLE "inventory_vouchers"
        DROP COLUMN "reversal_reason",
        DROP COLUMN "reversed_at",
        DROP COLUMN "reversed_by_id",
        DROP COLUMN "reversed_by",
        DROP COLUMN "is_reversed",
        DROP COLUMN "reversal_of_id"
    `);
    await queryRunner.query(`
      ALTER TABLE "inventory_vouchers"
        ADD CONSTRAINT "CHK_inventory_vouchers_type" CHECK ("voucher_type" IN ('OPENING', 'COUNT'))
    `);
  }
}
