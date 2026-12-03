import { MigrationInterface, QueryRunner } from 'typeorm';
import { buildCashFlowSqlCondition } from '../../finance/cash-account.utils';

export class CashAccountsAndTransactionAccountFk1795318400000
  implements MigrationInterface
{
  name = 'CashAccountsAndTransactionAccountFk1795318400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "cash_accounts" (` +
        `"id" SERIAL NOT NULL, ` +
        `"code" character varying(64) NOT NULL, ` +
        `"name" character varying(200) NOT NULL, ` +
        `"type" character varying(24) NOT NULL DEFAULT 'CASH', ` +
        `"bank_name" character varying(150), ` +
        `"account_number" character varying(64), ` +
        `"account_holder" character varying(200), ` +
        `"initial_balance" numeric(15,2) NOT NULL DEFAULT '0', ` +
        `"is_system" boolean NOT NULL DEFAULT false, ` +
        `"is_active" boolean NOT NULL DEFAULT true, ` +
        `"is_default" boolean NOT NULL DEFAULT false, ` +
        `"sort_order" integer NOT NULL DEFAULT 100, ` +
        `"note" text, ` +
        `"created_by" character varying, ` +
        `"updated_by" character varying, ` +
        `"created_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `"updated_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `CONSTRAINT "CHK_cash_accounts_type" CHECK ("type" IN ('CASH', 'BANK', 'UNCLASSIFIED')), ` +
        `CONSTRAINT "UQ_cash_accounts_code" UNIQUE ("code"), ` +
        `CONSTRAINT "PK_cash_accounts_id" PRIMARY KEY ("id")` +
      `)`,
    );

    // Seed system account "Chưa phân loại" and baseline default cash/bank accounts
    await queryRunner.query(
      `INSERT INTO "cash_accounts" ("code", "name", "type", "is_system", "is_active", "is_default", "sort_order", "note") VALUES ` +
        `('UNCLASSIFIED', 'Chưa phân loại', 'UNCLASSIFIED', true, true, false, 999, 'Tài khoản hệ thống cho giao dịch lịch sử chưa gắn quỹ/ngân hàng'), ` +
        `('CASH_MAIN', 'Quỹ tiền mặt chính', 'CASH', false, true, true, 1, 'Quỹ tiền mặt mặc định'), ` +
        `('BANK_MAIN', 'Tài khoản ngân hàng chính', 'BANK', false, true, false, 2, 'Tài khoản ngân hàng mặc định') ` +
      `ON CONFLICT ("code") DO NOTHING`,
    );

    await queryRunner.query(
      `ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "cash_account_id" integer`,
    );

    // Preserve historical cash-flow totals: assign only cash-flow legacy transactions without account to UNCLASSIFIED;
    // non-cash accounting entries (e.g. COGS GOODS_ISSUE_PRODUCT / GOODS_ISSUE_NPL) must remain NULL.
    await queryRunner.query(
      `UPDATE "transactions" ` +
        `SET "cash_account_id" = (SELECT "id" FROM "cash_accounts" WHERE "code" = 'UNCLASSIFIED' LIMIT 1) ` +
        `WHERE "cash_account_id" IS NULL AND ${buildCashFlowSqlCondition('"reference_type"')}`,
    );

    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_transactions_cash_account_date" ON "transactions" ("cash_account_id", "date")`,
    );

    await queryRunner.query(
      `DO $$ BEGIN ` +
        `IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FK_transactions_cash_account') THEN ` +
          `ALTER TABLE "transactions" ADD CONSTRAINT "FK_transactions_cash_account" FOREIGN KEY ("cash_account_id") REFERENCES "cash_accounts"("id") ON DELETE SET NULL; ` +
        `END IF; ` +
      `END $$`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "transactions" DROP CONSTRAINT IF EXISTS "FK_transactions_cash_account"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_transactions_cash_account_date"`,
    );
    await queryRunner.query(
      `ALTER TABLE "transactions" DROP COLUMN IF EXISTS "cash_account_id"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "cash_accounts"`);
  }
}
