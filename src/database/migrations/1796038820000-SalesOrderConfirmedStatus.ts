import { MigrationInterface, QueryRunner } from 'typeorm';

export class SalesOrderConfirmedStatus1796038820000 implements MigrationInterface {
  name = 'SalesOrderConfirmedStatus1796038820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TYPE "sales_orders_status_enum" RENAME TO "sales_orders_status_enum_old"`);
    await queryRunner.query(
      `CREATE TYPE "sales_orders_status_enum" AS ENUM('QUOTATION', 'SO_PENDING', 'SO_CONFIRMED', 'SAMPLE_APPROVED', 'DEPOSITED', 'IN_PRODUCTION', 'PLANNED', 'PARTIAL_DELIVERY', 'DELIVERED', 'COMPLETED', 'CANCELLED')`,
    );
    await queryRunner.query(`ALTER TABLE "sales_orders" ALTER COLUMN "status" DROP DEFAULT`);
    await queryRunner.query(
      `ALTER TABLE "sales_orders" ALTER COLUMN "status" TYPE "sales_orders_status_enum" USING "status"::text::"sales_orders_status_enum"`,
    );
    await queryRunner.query(`ALTER TABLE "sales_orders" ALTER COLUMN "status" SET DEFAULT 'QUOTATION'`);
    await queryRunner.query(`DROP TYPE "sales_orders_status_enum_old"`);
    await queryRunner.query(
      `UPDATE "sales_orders" SET "status" = 'SO_CONFIRMED' WHERE "status" = 'SO_PENDING' AND "confirmed_at" IS NOT NULL`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`UPDATE "sales_orders" SET "status" = 'SO_PENDING' WHERE "status" = 'SO_CONFIRMED'`);
    await queryRunner.query(`ALTER TYPE "sales_orders_status_enum" RENAME TO "sales_orders_status_enum_old"`);
    await queryRunner.query(
      `CREATE TYPE "sales_orders_status_enum" AS ENUM('QUOTATION', 'SO_PENDING', 'SAMPLE_APPROVED', 'DEPOSITED', 'IN_PRODUCTION', 'PLANNED', 'PARTIAL_DELIVERY', 'DELIVERED', 'COMPLETED', 'CANCELLED')`,
    );
    await queryRunner.query(`ALTER TABLE "sales_orders" ALTER COLUMN "status" DROP DEFAULT`);
    await queryRunner.query(
      `ALTER TABLE "sales_orders" ALTER COLUMN "status" TYPE "sales_orders_status_enum" USING "status"::text::"sales_orders_status_enum"`,
    );
    await queryRunner.query(`ALTER TABLE "sales_orders" ALTER COLUMN "status" SET DEFAULT 'QUOTATION'`);
    await queryRunner.query(`DROP TYPE "sales_orders_status_enum_old"`);
  }
}
