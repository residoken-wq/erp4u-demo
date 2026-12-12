import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPosShiftIdToSalesOrdersAndTransactions1795318710000
  implements MigrationInterface
{
  name = 'AddPosShiftIdToSalesOrdersAndTransactions1795318710000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "sales_orders" ADD COLUMN IF NOT EXISTS "pos_shift_id" integer`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_sales_orders_pos_shift_id" ON "sales_orders" ("pos_shift_id")`,
    );
    await queryRunner.query(
      `DO $$ BEGIN ` +
        `IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FK_sales_orders_pos_shift') THEN ` +
          `ALTER TABLE "sales_orders" ADD CONSTRAINT "FK_sales_orders_pos_shift" FOREIGN KEY ("pos_shift_id") REFERENCES "pos_shifts"("id") ON DELETE RESTRICT; ` +
        `END IF; ` +
      `END $$`,
    );

    await queryRunner.query(
      `ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "pos_shift_id" integer`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_transactions_pos_shift_id" ON "transactions" ("pos_shift_id")`,
    );
    await queryRunner.query(
      `DO $$ BEGIN ` +
        `IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FK_transactions_pos_shift') THEN ` +
          `ALTER TABLE "transactions" ADD CONSTRAINT "FK_transactions_pos_shift" FOREIGN KEY ("pos_shift_id") REFERENCES "pos_shifts"("id") ON DELETE SET NULL; ` +
        `END IF; ` +
      `END $$`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "transactions" DROP CONSTRAINT IF EXISTS "FK_transactions_pos_shift"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_transactions_pos_shift_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "transactions" DROP COLUMN IF EXISTS "pos_shift_id"`,
    );

    await queryRunner.query(
      `ALTER TABLE "sales_orders" DROP CONSTRAINT IF EXISTS "FK_sales_orders_pos_shift"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_sales_orders_pos_shift_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_orders" DROP COLUMN IF EXISTS "pos_shift_id"`,
    );
  }
}
