import { MigrationInterface, QueryRunner } from 'typeorm';

export class CostSnapshotA11795968820000 implements MigrationInterface {
  name = 'CostSnapshotA11795968820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "production_orders" ADD COLUMN "standard_cost_snapshot" jsonb NULL');
    await queryRunner.query('ALTER TABLE "sales_order_items" ADD COLUMN "expected_cost_snapshot" jsonb NULL');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "sales_order_items" DROP COLUMN "expected_cost_snapshot"');
    await queryRunner.query('ALTER TABLE "production_orders" DROP COLUMN "standard_cost_snapshot"');
  }
}
