import { MigrationInterface, QueryRunner } from 'typeorm';

export class CostAllocationA21795978820000 implements MigrationInterface {
  name = 'CostAllocationA21795978820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "production_order_receipt_allocations" ADD "allocated_cost" numeric(20,4), ADD "cost_status" varchar');
    await queryRunner.query('ALTER TABLE "stock_history" ADD "production_cost_snapshot" jsonb');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "stock_history" DROP COLUMN "production_cost_snapshot"');
    await queryRunner.query('ALTER TABLE "production_order_receipt_allocations" DROP COLUMN "cost_status", DROP COLUMN "allocated_cost"');
  }
}
