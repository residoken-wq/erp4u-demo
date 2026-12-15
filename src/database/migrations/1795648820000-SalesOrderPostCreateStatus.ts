import { MigrationInterface, QueryRunner } from 'typeorm';

export class SalesOrderPostCreateStatus1795648820000 implements MigrationInterface {
  name = 'SalesOrderPostCreateStatus1795648820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "sales_orders"
        ADD "post_create_status" character varying(20) NOT NULL DEFAULT 'COMPLETED',
        ADD "post_create_state" jsonb,
        ADD "post_create_error" text
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_sales_orders_post_create_status" ON "sales_orders" ("post_create_status")`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_sales_orders_post_create_status"`);
    await queryRunner.query(`
      ALTER TABLE "sales_orders"
        DROP COLUMN "post_create_error",
        DROP COLUMN "post_create_state",
        DROP COLUMN "post_create_status"
    `);
  }
}
