import { MigrationInterface, QueryRunner } from 'typeorm';

export class ProductionOrderCancellationAndBomSnapshot1795578820000 implements MigrationInterface {
  name = 'ProductionOrderCancellationAndBomSnapshot1795578820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "production_orders"
        ADD "bom_snapshot" jsonb,
        ADD "cancellation_reason" text,
        ADD "cancelled_by" character varying,
        ADD "cancelled_by_id" integer,
        ADD "cancelled_at" timestamp
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "production_orders"
        DROP COLUMN "cancelled_at",
        DROP COLUMN "cancelled_by_id",
        DROP COLUMN "cancelled_by",
        DROP COLUMN "cancellation_reason",
        DROP COLUMN "bom_snapshot"
    `);
  }
}
