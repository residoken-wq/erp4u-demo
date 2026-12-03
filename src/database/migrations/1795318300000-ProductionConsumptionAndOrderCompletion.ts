import { MigrationInterface, QueryRunner } from 'typeorm';

export class ProductionConsumptionAndOrderCompletion1795318300000
  implements MigrationInterface
{
  name = 'ProductionConsumptionAndOrderCompletion1795318300000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "goods_issues" ADD COLUMN IF NOT EXISTS "production_order_id" integer`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_goods_issues_production_order_id" ON "goods_issues" ("production_order_id")`,
    );

    await queryRunner.query(
      `ALTER TABLE "production_orders" ` +
        `ADD COLUMN IF NOT EXISTS "actual_received_quantity" numeric(15,2), ` +
        `ADD COLUMN IF NOT EXISTS "completed_warehouse_code" character varying(64), ` +
        `ADD COLUMN IF NOT EXISTS "completed_by" character varying, ` +
        `ADD COLUMN IF NOT EXISTS "completed_by_id" integer, ` +
        `ADD COLUMN IF NOT EXISTS "completed_at" TIMESTAMP, ` +
        `ADD COLUMN IF NOT EXISTS "completion_stock_history_id" integer, ` +
        `ADD COLUMN IF NOT EXISTS "completion_receipt_id" integer, ` +
        `ADD COLUMN IF NOT EXISTS "completion_idempotency_key" character varying(100), ` +
        `ADD COLUMN IF NOT EXISTS "completion_note" text`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_production_orders_completion_idempotency_key" ` +
        `ON "production_orders" ("completion_idempotency_key") ` +
        `WHERE "completion_idempotency_key" IS NOT NULL`,
    );

    await queryRunner.query(
      `CREATE TABLE "production_consumptions" (` +
        `"id" SERIAL NOT NULL, ` +
        `"code" character varying(64) NOT NULL, ` +
        `"production_order_id" integer NOT NULL, ` +
        `"pfo_id" integer, ` +
        `"consumption_date" date NOT NULL, ` +
        `"idempotency_key" character varying(100), ` +
        `"note" text, ` +
        `"recorded_by" character varying, ` +
        `"recorded_by_id" integer, ` +
        `"created_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `"updated_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `CONSTRAINT "UQ_production_consumptions_code" UNIQUE ("code"), ` +
        `CONSTRAINT "UQ_production_consumptions_idempotency_key" UNIQUE ("idempotency_key"), ` +
        `CONSTRAINT "PK_production_consumptions_id" PRIMARY KEY ("id"), ` +
        `CONSTRAINT "FK_production_consumptions_order" FOREIGN KEY ("production_order_id") REFERENCES "production_orders"("id") ON DELETE CASCADE` +
        `)`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_production_consumptions_order" ON "production_consumptions" ("production_order_id")`,
    );

    await queryRunner.query(
      `CREATE TABLE "production_consumption_items" (` +
        `"id" SERIAL NOT NULL, ` +
        `"consumption_id" integer NOT NULL, ` +
        `"production_order_id" integer NOT NULL, ` +
        `"goods_issue_id" integer NOT NULL, ` +
        `"goods_issue_item_id" integer NOT NULL, ` +
        `"material_id" integer, ` +
        `"product_id" integer, ` +
        `"item_code" character varying(100) NOT NULL, ` +
        `"item_name" character varying(255) NOT NULL, ` +
        `"unit" character varying(50), ` +
        `"bom_quantity" numeric(15,2) NOT NULL DEFAULT '0', ` +
        `"issued_quantity" numeric(15,2) NOT NULL DEFAULT '0', ` +
        `"quantity" numeric(15,2) NOT NULL, ` +
        `"note" text, ` +
        `"created_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `CONSTRAINT "CHK_production_consumption_items_qty" CHECK ("quantity" > 0), ` +
        `CONSTRAINT "PK_production_consumption_items_id" PRIMARY KEY ("id"), ` +
        `CONSTRAINT "FK_production_consumption_items_consumption" FOREIGN KEY ("consumption_id") REFERENCES "production_consumptions"("id") ON DELETE CASCADE, ` +
        `CONSTRAINT "FK_production_consumption_items_gi_item" FOREIGN KEY ("goods_issue_item_id") REFERENCES "goods_issue_items"("id") ON DELETE RESTRICT` +
        `)`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_production_consumption_items_consumption" ON "production_consumption_items" ("consumption_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_production_consumption_items_order" ON "production_consumption_items" ("production_order_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_production_consumption_items_gi_item" ON "production_consumption_items" ("goods_issue_item_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_production_consumption_items_gi_item"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_production_consumption_items_order"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_production_consumption_items_consumption"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "production_consumption_items"`);

    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_production_consumptions_order"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "production_consumptions"`);

    await queryRunner.query(
      `DROP INDEX IF EXISTS "UQ_production_orders_completion_idempotency_key"`,
    );
    await queryRunner.query(
      `ALTER TABLE "production_orders" ` +
        `DROP COLUMN IF EXISTS "completion_note", ` +
        `DROP COLUMN IF EXISTS "completion_idempotency_key", ` +
        `DROP COLUMN IF EXISTS "completion_receipt_id", ` +
        `DROP COLUMN IF EXISTS "completion_stock_history_id", ` +
        `DROP COLUMN IF EXISTS "completed_at", ` +
        `DROP COLUMN IF EXISTS "completed_by_id", ` +
        `DROP COLUMN IF EXISTS "completed_by", ` +
        `DROP COLUMN IF EXISTS "completed_warehouse_code", ` +
        `DROP COLUMN IF EXISTS "actual_received_quantity"`,
    );

    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_goods_issues_production_order_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "goods_issues" DROP COLUMN IF EXISTS "production_order_id"`,
    );
  }
}
