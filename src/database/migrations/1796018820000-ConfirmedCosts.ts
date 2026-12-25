import { MigrationInterface, QueryRunner } from 'typeorm';

export class ConfirmedCosts1796018820000 implements MigrationInterface {
  name = 'ConfirmedCosts1796018820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "goods_receipt_items" ADD COLUMN "receipt_cost_snapshot" jsonb NULL');
    await queryRunner.query('ALTER TABLE "sales_orders" ADD COLUMN "confirmed_estimate" jsonb NULL');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "sales_orders" DROP COLUMN "confirmed_estimate"');
    await queryRunner.query('ALTER TABLE "goods_receipt_items" DROP COLUMN "receipt_cost_snapshot"');
  }
}
