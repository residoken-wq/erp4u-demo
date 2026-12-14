import { MigrationInterface, QueryRunner } from 'typeorm';

export class CustomerOpeningReceiptIntegrity1795358820000 implements MigrationInterface {
  name = 'CustomerOpeningReceiptIntegrity1795358820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "customer_opening_requests" (
        "customer_id" integer NOT NULL,
        "request_key" varchar(100) NOT NULL,
        "fingerprint" varchar(64),
        "action" varchar(10) NOT NULL,
        "operation" varchar(6),
        "result" jsonb NOT NULL,
        CONSTRAINT "PK_customer_opening_requests" PRIMARY KEY ("customer_id", "request_key")
      )
    `);
    await queryRunner.query(`
      INSERT INTO "customer_opening_requests" ("customer_id", "request_key", "action", "result")
      SELECT opening.customer_id, opening.request_key,
        CASE WHEN opening.created_at = opening.updated_at THEN 'can_create' ELSE 'can_update' END,
        to_jsonb(opening)
      FROM "customer_opening_balances" opening
      WHERE opening.request_key IS NOT NULL AND opening.request_key <> ''
    `);
    await queryRunner.query('ALTER TABLE "transactions" ADD COLUMN "customer_opening_balance_id" integer');
    await queryRunner.query(`
      UPDATE "transactions" AS tx
      SET "customer_opening_balance_id" = opening.id
      FROM "customer_opening_balances" AS opening
      WHERE tx.reference_code = opening.code AND tx.type = 'INCOME' AND tx.reference_type = 'SALES'
    `);
    await queryRunner.query(`
      ALTER TABLE "transactions" ADD CONSTRAINT "FK_transactions_customer_opening_balance"
      FOREIGN KEY ("customer_opening_balance_id") REFERENCES "customer_opening_balances"("id") ON DELETE RESTRICT
    `);
    await queryRunner.query('CREATE INDEX "IDX_transactions_customer_opening_balance_id" ON "transactions" ("customer_opening_balance_id")');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX "IDX_transactions_customer_opening_balance_id"');
    await queryRunner.query('ALTER TABLE "transactions" DROP CONSTRAINT "FK_transactions_customer_opening_balance"');
    await queryRunner.query('ALTER TABLE "transactions" DROP COLUMN "customer_opening_balance_id"');
    await queryRunner.query('DROP TABLE "customer_opening_requests"');
  }
}
