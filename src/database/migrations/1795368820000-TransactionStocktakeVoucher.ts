import { MigrationInterface, QueryRunner } from 'typeorm';

export class TransactionStocktakeVoucher1795368820000 implements MigrationInterface {
  name = 'TransactionStocktakeVoucher1795368820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "transactions"
        ADD COLUMN "stocktake_voucher_id" integer,
        ADD CONSTRAINT "FK_transactions_stocktake_voucher"
          FOREIGN KEY ("stocktake_voucher_id") REFERENCES "inventory_vouchers" ("id") ON DELETE RESTRICT
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_transactions_stocktake_voucher_type_code"
        ON "transactions" ("stocktake_voucher_id", "reference_type", "reference_code")
        WHERE "stocktake_voucher_id" IS NOT NULL
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX "UQ_transactions_stocktake_voucher_type_code"');
    await queryRunner.query('ALTER TABLE "transactions" DROP COLUMN "stocktake_voucher_id"');
  }
}
