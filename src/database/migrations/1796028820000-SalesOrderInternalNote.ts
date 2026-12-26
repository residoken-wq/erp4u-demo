import { MigrationInterface, QueryRunner } from 'typeorm';

export class SalesOrderInternalNote1796028820000 implements MigrationInterface {
  name = 'SalesOrderInternalNote1796028820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "sales_orders" ADD COLUMN "internal_note" text NULL');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "sales_orders" DROP COLUMN "internal_note"');
  }
}
