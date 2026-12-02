import { MigrationInterface, QueryRunner } from 'typeorm';

export class PurchaseReturns1795318040000 implements MigrationInterface {
  name = 'PurchaseReturns1795318040000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "supplier_transactions_type_enum" ADD VALUE IF NOT EXISTS 'RETURN_NPL'`,
    );

    await queryRunner.query(
      `CREATE TABLE "purchase_returns" ("id" SERIAL NOT NULL, "code" character varying(50) NOT NULL, "return_type" character varying(40) NOT NULL, "status" character varying(30) NOT NULL DEFAULT 'DRAFT', "po_id" integer, "goods_receipt_id" integer, "goods_issue_id" integer, "pfo_id" integer, "supplier_id" integer NOT NULL, "warehouse_code" character varying(50) NOT NULL DEFAULT 'KHO_NPL', "settlement_method" character varying(30) NOT NULL DEFAULT 'DEBT_OFFSET', "total_goods_amount" numeric(15,2) NOT NULL DEFAULT '0', "shipping_fee_refund" numeric(15,2) NOT NULL DEFAULT '0', "total_amount" numeric(15,2) NOT NULL DEFAULT '0', "refund_amount" numeric(15,2) NOT NULL DEFAULT '0', "debt_reduced_amount" numeric(15,2) NOT NULL DEFAULT '0', "finance_transaction_id" integer, "supplier_vat_adjust_code" character varying(100), "reason" text, "note" text, "return_date" date, "is_overdue" boolean NOT NULL DEFAULT false, "return_window_days" integer NOT NULL DEFAULT '30', "overdue_warning" text, "request_key" character varying(160), "confirm_request_key" character varying(160), "created_by" character varying(150), "submitted_by" character varying(150), "submitted_at" TIMESTAMP, "confirmed_by" character varying(150), "confirmed_at" TIMESTAMP, "completed_by" character varying(150), "completed_at" TIMESTAMP, "cancelled_by" character varying(150), "cancelled_at" TIMESTAMP, "cancel_reason" text, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_0d81377b1640ce9ca35c7a4f30a" UNIQUE ("code"), CONSTRAINT "UQ_20f90c516f20f70ee00325a72b6" UNIQUE ("request_key"), CONSTRAINT "UQ_273652731f9f3bcd6419f2eaebe" UNIQUE ("confirm_request_key"), CONSTRAINT "CHK_b24fa8e6355c6c0457d47ac0da" CHECK ("debt_reduced_amount" >= 0), CONSTRAINT "CHK_a02b93b3ad1994b5f49e14bf2d" CHECK ("refund_amount" >= 0), CONSTRAINT "CHK_b44d75d090ef47b100eb473f88" CHECK ("total_amount" >= 0), CONSTRAINT "CHK_ac02fb661c9e9d97a49062d9f8" CHECK ("shipping_fee_refund" >= 0), CONSTRAINT "CHK_7448cf4338a69adc56f379786d" CHECK ("total_goods_amount" >= 0), CONSTRAINT "CHK_9242e55b56a20d74e2eee6f63a" CHECK ("settlement_method" IN ('DEBT_OFFSET', 'CASH_REFUND', 'NPL_RETURN_ONLY')), CONSTRAINT "CHK_0e31cc22f20ec044260ebe2583" CHECK ("status" IN ('DRAFT', 'PENDING_STOCK', 'STOCK_CONFIRMED', 'COMPLETED', 'CANCELLED')), CONSTRAINT "CHK_c2cec8cfd0e3f85d28927aa1b7" CHECK ("return_type" IN ('VENDOR_RETURN', 'OUTSOURCING_MATERIAL_RETURN')), CONSTRAINT "PK_cc2ea54a32938fc38a4e5442330" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_ebee913894ce8cbe5758d22d7c" ON "purchase_returns" ("status", "created_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_7ddfcb8308e8b1671bd4369d60" ON "purchase_returns" ("supplier_id", "status")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_f2843739c580954aa58d57f00b" ON "purchase_returns" ("goods_issue_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_62acd49495edabdbd3f32f5f2c" ON "purchase_returns" ("goods_receipt_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_d794cb1bf9e1ef53ef8edc8c55" ON "purchase_returns" ("po_id", "status")`,
    );

    await queryRunner.query(
      `CREATE TABLE "purchase_return_items" ("id" SERIAL NOT NULL, "return_id" integer NOT NULL, "child_po_id" integer, "po_item_id" integer, "goods_receipt_item_id" integer, "goods_issue_item_id" integer, "material_id" integer, "product_id" integer, "warehouse_code" character varying(50), "quantity" numeric(15,3) NOT NULL, "unit_price" numeric(15,2) NOT NULL DEFAULT '0', "subtotal" numeric(15,2) NOT NULL DEFAULT '0', "packing_data" jsonb, "stock_history_id" integer, "note" text, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "CHK_08a23f89b2f5cca8cab683daa6" CHECK ("subtotal" >= 0), CONSTRAINT "CHK_23e8427bf2efa880f4602b6ac2" CHECK ("unit_price" >= 0), CONSTRAINT "CHK_5b2ab88a86dbfbcb723ccee1dc" CHECK ("quantity" > 0), CONSTRAINT "PK_b392d1493da8d20117cc5f0c135" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_5f46da63a216deb62030950791" ON "purchase_return_items" ("goods_issue_item_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_fe81b2285aeb15c1a5de6eb8bf" ON "purchase_return_items" ("goods_receipt_item_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_1a16db760634a10f804a1e989f" ON "purchase_return_items" ("po_item_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_4f0646c71c45adbf36c2a02e24" ON "purchase_return_items" ("child_po_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_f4680b57ad2f4c71b97657be4c" ON "purchase_return_items" ("return_id")`,
    );

    await queryRunner.query(
      `ALTER TABLE "purchase_returns" ADD CONSTRAINT "FK_1585d9a9e1066ae445edc8ca5df" FOREIGN KEY ("po_id") REFERENCES "purchase_orders"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "purchase_returns" ADD CONSTRAINT "FK_62acd49495edabdbd3f32f5f2c0" FOREIGN KEY ("goods_receipt_id") REFERENCES "goods_receipts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "purchase_returns" ADD CONSTRAINT "FK_f2843739c580954aa58d57f00bb" FOREIGN KEY ("goods_issue_id") REFERENCES "goods_issues"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "purchase_returns" ADD CONSTRAINT "FK_8c67adeb896936f85272e7e8b16" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );

    await queryRunner.query(
      `ALTER TABLE "purchase_return_items" ADD CONSTRAINT "FK_f4680b57ad2f4c71b97657be4cf" FOREIGN KEY ("return_id") REFERENCES "purchase_returns"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "purchase_return_items" ADD CONSTRAINT "FK_4f0646c71c45adbf36c2a02e24a" FOREIGN KEY ("child_po_id") REFERENCES "purchase_orders"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "purchase_return_items" ADD CONSTRAINT "FK_1a16db760634a10f804a1e989f2" FOREIGN KEY ("po_item_id") REFERENCES "purchase_order_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "purchase_return_items" ADD CONSTRAINT "FK_fe81b2285aeb15c1a5de6eb8bfa" FOREIGN KEY ("goods_receipt_item_id") REFERENCES "goods_receipt_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "purchase_return_items" ADD CONSTRAINT "FK_5f46da63a216deb62030950791f" FOREIGN KEY ("goods_issue_item_id") REFERENCES "goods_issue_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "purchase_return_items" ADD CONSTRAINT "FK_a69eac4f6f72a25d44430aff73d" FOREIGN KEY ("material_id") REFERENCES "materials"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "purchase_return_items" ADD CONSTRAINT "FK_0d0de1a0fceb2ca709521541830" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "purchase_return_items" DROP CONSTRAINT "FK_0d0de1a0fceb2ca709521541830"`,
    );
    await queryRunner.query(
      `ALTER TABLE "purchase_return_items" DROP CONSTRAINT "FK_a69eac4f6f72a25d44430aff73d"`,
    );
    await queryRunner.query(
      `ALTER TABLE "purchase_return_items" DROP CONSTRAINT "FK_5f46da63a216deb62030950791f"`,
    );
    await queryRunner.query(
      `ALTER TABLE "purchase_return_items" DROP CONSTRAINT "FK_fe81b2285aeb15c1a5de6eb8bfa"`,
    );
    await queryRunner.query(
      `ALTER TABLE "purchase_return_items" DROP CONSTRAINT "FK_1a16db760634a10f804a1e989f2"`,
    );
    await queryRunner.query(
      `ALTER TABLE "purchase_return_items" DROP CONSTRAINT "FK_4f0646c71c45adbf36c2a02e24a"`,
    );
    await queryRunner.query(
      `ALTER TABLE "purchase_return_items" DROP CONSTRAINT "FK_f4680b57ad2f4c71b97657be4cf"`,
    );

    await queryRunner.query(
      `ALTER TABLE "purchase_returns" DROP CONSTRAINT "FK_8c67adeb896936f85272e7e8b16"`,
    );
    await queryRunner.query(
      `ALTER TABLE "purchase_returns" DROP CONSTRAINT "FK_f2843739c580954aa58d57f00bb"`,
    );
    await queryRunner.query(
      `ALTER TABLE "purchase_returns" DROP CONSTRAINT "FK_62acd49495edabdbd3f32f5f2c0"`,
    );
    await queryRunner.query(
      `ALTER TABLE "purchase_returns" DROP CONSTRAINT "FK_1585d9a9e1066ae445edc8ca5df"`,
    );

    await queryRunner.query(
      `DROP INDEX "IDX_f4680b57ad2f4c71b97657be4c"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_4f0646c71c45adbf36c2a02e24"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_1a16db760634a10f804a1e989f"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_fe81b2285aeb15c1a5de6eb8bf"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_5f46da63a216deb62030950791"`,
    );
    await queryRunner.query(`DROP TABLE "purchase_return_items"`);

    await queryRunner.query(
      `DROP INDEX "IDX_d794cb1bf9e1ef53ef8edc8c55"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_62acd49495edabdbd3f32f5f2c"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_f2843739c580954aa58d57f00b"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_7ddfcb8308e8b1671bd4369d60"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_ebee913894ce8cbe5758d22d7c"`,
    );
    await queryRunner.query(`DROP TABLE "purchase_returns"`);
  }
}
