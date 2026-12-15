import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPosTenderedAndChangeToSalesOrders1795658820000 implements MigrationInterface {
  name = 'AddPosTenderedAndChangeToSalesOrders1795658820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "sales_orders" ADD COLUMN IF NOT EXISTS "tendered_amount" numeric(15,2) NOT NULL DEFAULT '0'`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_orders" ADD COLUMN IF NOT EXISTS "change_amount" numeric(15,2) NOT NULL DEFAULT '0'`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "sales_orders" DROP COLUMN IF EXISTS "change_amount"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_orders" DROP COLUMN IF EXISTS "tendered_amount"`,
    );
  }
}
