import { MigrationInterface, QueryRunner } from 'typeorm';

export class PurchaseReturnDebtAllocations1795458820000 implements MigrationInterface {
  name = 'PurchaseReturnDebtAllocations1795458820000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "purchase_return_debt_allocations" (` +
        `"id" SERIAL NOT NULL, ` +
        `"purchase_return_id" integer NOT NULL, ` +
        `"po_id" integer NOT NULL, ` +
        `"amount" numeric(18,2) NOT NULL, ` +
        `"created_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `CONSTRAINT "CHK_purchase_return_debt_alloc_amount" CHECK ("amount" > 0), ` +
        `CONSTRAINT "PK_purchase_return_debt_alloc_id" PRIMARY KEY ("id"), ` +
        `CONSTRAINT "FK_purchase_return_debt_alloc_return" FOREIGN KEY ("purchase_return_id") ` +
        `REFERENCES "purchase_returns"("id") ON DELETE CASCADE ON UPDATE NO ACTION, ` +
        `CONSTRAINT "FK_purchase_return_debt_alloc_po" FOREIGN KEY ("po_id") ` +
        `REFERENCES "purchase_orders"("id") ON DELETE RESTRICT ON UPDATE NO ACTION)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_purchase_return_debt_alloc" ` +
        `ON "purchase_return_debt_allocations" ("purchase_return_id", "po_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_purchase_return_debt_alloc_po" ` +
        `ON "purchase_return_debt_allocations" ("po_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_purchase_return_debt_alloc_po"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_purchase_return_debt_alloc"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "purchase_return_debt_allocations"`);
  }
}
