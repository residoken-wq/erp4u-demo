import { MigrationInterface, QueryRunner } from 'typeorm';

export class CustomerCreditOffsetAndAccountingPeriods1795318500000
  implements MigrationInterface
{
  name = 'CustomerCreditOffsetAndAccountingPeriods1795318500000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "customer_credits" ` +
        `ADD COLUMN IF NOT EXISTS "sales_order_id" integer, ` +
        `ADD COLUMN IF NOT EXISTS "transaction_id" integer, ` +
        `ADD COLUMN IF NOT EXISTS "reversed_credit_id" integer, ` +
        `ADD COLUMN IF NOT EXISTS "idempotency_key" character varying(128), ` +
        `ADD COLUMN IF NOT EXISTS "created_by" character varying(120)`,
    );

    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_customer_credits_sales_order" ON "customer_credits" ("sales_order_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_customer_credits_transaction" ON "customer_credits" ("transaction_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_customer_credits_reversed" ON "customer_credits" ("reversed_credit_id")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_customer_credits_customer_idempotency" ` +
        `ON "customer_credits" ("customer_id", "idempotency_key") ` +
        `WHERE "idempotency_key" IS NOT NULL`,
    );

    await queryRunner.query(
      `DO $$ BEGIN ` +
        `IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FK_customer_credits_sales_order') THEN ` +
          `ALTER TABLE "customer_credits" ADD CONSTRAINT "FK_customer_credits_sales_order" FOREIGN KEY ("sales_order_id") REFERENCES "sales_orders"("id") ON DELETE SET NULL; ` +
        `END IF; ` +
        `IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FK_customer_credits_transaction') THEN ` +
          `ALTER TABLE "customer_credits" ADD CONSTRAINT "FK_customer_credits_transaction" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE SET NULL; ` +
        `END IF; ` +
        `IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FK_customer_credits_reversed') THEN ` +
          `ALTER TABLE "customer_credits" ADD CONSTRAINT "FK_customer_credits_reversed" FOREIGN KEY ("reversed_credit_id") REFERENCES "customer_credits"("id") ON DELETE SET NULL; ` +
        `END IF; ` +
      `END $$`,
    );

    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "accounting_periods" (` +
        `"id" SERIAL NOT NULL, ` +
        `"period_key" character varying(7) NOT NULL, ` +
        `"year" integer NOT NULL, ` +
        `"month" integer NOT NULL, ` +
        `"status" character varying(16) NOT NULL DEFAULT 'OPEN', ` +
        `"locked_at" TIMESTAMP, ` +
        `"locked_by" character varying(120), ` +
        `"locked_by_id" integer, ` +
        `"lock_note" text, ` +
        `"reopened_at" TIMESTAMP, ` +
        `"reopened_by" character varying(120), ` +
        `"reopened_by_id" integer, ` +
        `"reopen_reason" text, ` +
        `"created_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `"updated_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `CONSTRAINT "CHK_accounting_periods_status" CHECK ("status" IN ('OPEN', 'LOCKED')), ` +
        `CONSTRAINT "CHK_accounting_periods_month" CHECK ("month" >= 1 AND "month" <= 12), ` +
        `CONSTRAINT "UQ_accounting_periods_key" UNIQUE ("period_key"), ` +
        `CONSTRAINT "PK_accounting_periods_id" PRIMARY KEY ("id")` +
      `)`,
    );

    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "accounting_period_reconciliations" (` +
        `"id" SERIAL NOT NULL, ` +
        `"period_id" integer NOT NULL, ` +
        `"cash_account_id" integer NOT NULL, ` +
        `"book_opening_balance" numeric(15,2) NOT NULL DEFAULT '0', ` +
        `"book_inflow" numeric(15,2) NOT NULL DEFAULT '0', ` +
        `"book_outflow" numeric(15,2) NOT NULL DEFAULT '0', ` +
        `"book_closing_balance" numeric(15,2) NOT NULL DEFAULT '0', ` +
        `"actual_closing_balance" numeric(15,2), ` +
        `"difference_amount" numeric(15,2), ` +
        `"note" text, ` +
        `"reconciled_by" character varying(120), ` +
        `"reconciled_at" TIMESTAMP, ` +
        `"created_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `"updated_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `CONSTRAINT "UQ_accounting_period_reconciliations_period_account" UNIQUE ("period_id", "cash_account_id"), ` +
        `CONSTRAINT "PK_accounting_period_reconciliations_id" PRIMARY KEY ("id"), ` +
        `CONSTRAINT "FK_period_recon_period" FOREIGN KEY ("period_id") REFERENCES "accounting_periods"("id") ON DELETE CASCADE, ` +
        `CONSTRAINT "FK_period_recon_account" FOREIGN KEY ("cash_account_id") REFERENCES "cash_accounts"("id") ON DELETE CASCADE` +
      `)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "accounting_period_reconciliations"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "accounting_periods"`);

    await queryRunner.query(
      `ALTER TABLE "customer_credits" DROP CONSTRAINT IF EXISTS "FK_customer_credits_reversed"`,
    );
    await queryRunner.query(
      `ALTER TABLE "customer_credits" DROP CONSTRAINT IF EXISTS "FK_customer_credits_transaction"`,
    );
    await queryRunner.query(
      `ALTER TABLE "customer_credits" DROP CONSTRAINT IF EXISTS "FK_customer_credits_sales_order"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "UQ_customer_credits_customer_idempotency"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_customer_credits_reversed"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_customer_credits_transaction"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_customer_credits_sales_order"`,
    );
    await queryRunner.query(
      `ALTER TABLE "customer_credits" ` +
        `DROP COLUMN IF EXISTS "created_by", ` +
        `DROP COLUMN IF EXISTS "idempotency_key", ` +
        `DROP COLUMN IF EXISTS "reversed_credit_id", ` +
        `DROP COLUMN IF EXISTS "transaction_id", ` +
        `DROP COLUMN IF EXISTS "sales_order_id"`,
    );
  }
}
