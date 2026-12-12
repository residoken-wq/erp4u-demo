import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreatePosShiftsAndMovements1795318700000
  implements MigrationInterface
{
  name = 'CreatePosShiftsAndMovements1795318700000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "pos_shifts" (` +
        `"id" SERIAL NOT NULL, ` +
        `"shift_code" character varying(40) NOT NULL, ` +
        `"register_code" character varying(50) NOT NULL DEFAULT 'QUAY-01', ` +
        `"cashier_id" integer NOT NULL, ` +
        `"cash_account_id" integer NOT NULL, ` +
        `"business_date" date NOT NULL, ` +
        `"status" character varying(16) NOT NULL DEFAULT 'OPEN', ` +
        `"opening_cash" numeric(15,2) NOT NULL DEFAULT '0', ` +
        `"cash_in_total" numeric(15,2) NOT NULL DEFAULT '0', ` +
        `"cash_out_total" numeric(15,2) NOT NULL DEFAULT '0', ` +
        `"expected_cash" numeric(15,2), ` +
        `"actual_cash" numeric(15,2), ` +
        `"difference_amount" numeric(15,2), ` +
        `"denominations" jsonb, ` +
        `"opening_note" text, ` +
        `"closing_note" text, ` +
        `"opened_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `"closed_at" TIMESTAMP, ` +
        `"closed_by_id" integer, ` +
        `"close_request_key" character varying(64), ` +
        `"difference_transaction_id" integer, ` +
        `"created_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `"updated_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `CONSTRAINT "UQ_pos_shifts_shift_code" UNIQUE ("shift_code"), ` +
        `CONSTRAINT "CHK_pos_shifts_status" CHECK ("status" IN ('OPEN', 'CLOSED')), ` +
        `CONSTRAINT "CHK_pos_shifts_opening_cash" CHECK ("opening_cash" >= 0), ` +
        `CONSTRAINT "CHK_pos_shifts_actual_cash" CHECK ("actual_cash" IS NULL OR "actual_cash" >= 0), ` +
        `CONSTRAINT "PK_pos_shifts_id" PRIMARY KEY ("id"), ` +
        `CONSTRAINT "FK_pos_shifts_cashier" FOREIGN KEY ("cashier_id") REFERENCES "users"("id") ON DELETE RESTRICT, ` +
        `CONSTRAINT "FK_pos_shifts_cash_account" FOREIGN KEY ("cash_account_id") REFERENCES "cash_accounts"("id") ON DELETE RESTRICT, ` +
        `CONSTRAINT "FK_pos_shifts_closed_by" FOREIGN KEY ("closed_by_id") REFERENCES "users"("id") ON DELETE SET NULL, ` +
        `CONSTRAINT "FK_pos_shifts_difference_transaction" FOREIGN KEY ("difference_transaction_id") REFERENCES "transactions"("id") ON DELETE SET NULL` +
      `)`,
    );

    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_pos_shifts_open_cashier" ` +
        `ON "pos_shifts" ("cashier_id") WHERE "status" = 'OPEN'`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_pos_shifts_open_register" ` +
        `ON "pos_shifts" ("register_code") WHERE "status" = 'OPEN'`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_pos_shifts_close_request_key" ` +
        `ON "pos_shifts" ("close_request_key") WHERE "close_request_key" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_pos_shifts_business_date" ` +
        `ON "pos_shifts" ("business_date", "status")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_pos_shifts_cashier_id" ` +
        `ON "pos_shifts" ("cashier_id", "opened_at")`,
    );

    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "pos_shift_cash_movements" (` +
        `"id" SERIAL NOT NULL, ` +
        `"pos_shift_id" integer NOT NULL, ` +
        `"type" character varying(16) NOT NULL, ` +
        `"amount" numeric(15,2) NOT NULL, ` +
        `"reason" text NOT NULL, ` +
        `"created_by_id" integer NOT NULL, ` +
        `"request_key" character varying(64), ` +
        `"transaction_id" integer, ` +
        `"created_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `CONSTRAINT "CHK_pos_shift_movements_type" CHECK ("type" IN ('CASH_IN', 'CASH_OUT')), ` +
        `CONSTRAINT "CHK_pos_shift_movements_amount" CHECK ("amount" > 0), ` +
        `CONSTRAINT "PK_pos_shift_cash_movements_id" PRIMARY KEY ("id"), ` +
        `CONSTRAINT "FK_pos_shift_movements_shift" FOREIGN KEY ("pos_shift_id") REFERENCES "pos_shifts"("id") ON DELETE CASCADE, ` +
        `CONSTRAINT "FK_pos_shift_movements_created_by" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT, ` +
        `CONSTRAINT "FK_pos_shift_movements_transaction" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE SET NULL` +
      `)`,
    );

    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_pos_shift_movements_shift_id" ` +
        `ON "pos_shift_cash_movements" ("pos_shift_id", "created_at")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_pos_shift_movements_request_key" ` +
        `ON "pos_shift_cash_movements" ("pos_shift_id", "request_key") WHERE "request_key" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "UQ_pos_shift_movements_request_key"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_pos_shift_movements_shift_id"`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS "pos_shift_cash_movements"`,
    );

    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_pos_shifts_cashier_id"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_pos_shifts_business_date"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "UQ_pos_shifts_close_request_key"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "UQ_pos_shifts_open_register"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "UQ_pos_shifts_open_cashier"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "pos_shifts"`);
  }
}
