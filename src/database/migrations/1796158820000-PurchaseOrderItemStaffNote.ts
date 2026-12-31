import { MigrationInterface, QueryRunner } from 'typeorm';

export class PurchaseOrderItemStaffNote1796158820000 implements MigrationInterface {
  name = 'PurchaseOrderItemStaffNote1796158820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "purchase_order_items" ADD COLUMN "staff_note" text NULL');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "purchase_order_items" DROP COLUMN "staff_note"');
  }
}
