import { MigrationInterface, QueryRunner } from 'typeorm';

export class SalesOrderPostCreateAttempts1795718820000 implements MigrationInterface {
  name = 'SalesOrderPostCreateAttempts1795718820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "sales_orders" ADD "post_create_attempts" integer NOT NULL DEFAULT '0', ADD "post_create_last_attempt_at" TIMESTAMP`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "sales_orders" DROP COLUMN "post_create_last_attempt_at", DROP COLUMN "post_create_attempts"`,
    );
  }
}
