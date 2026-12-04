import { MigrationInterface, QueryRunner } from 'typeorm';

export class SalesReturns1795318020000 implements MigrationInterface {
  name = 'SalesReturns1795318020000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "sales_returns" ("id" SERIAL NOT NULL, "return_code" character varying(60) NOT NULL, "sales_order_id" integer NOT NULL, "order_code" character varying(100) NOT NULL, "customer_id" integer, "customer_name" character varying(255), "status" character varying(30) NOT NULL DEFAULT 'DRAFT', "reason" text NOT NULL, "note" text, "target_warehouse_code" character varying(50) NOT NULL DEFAULT 'KHO_TP', "request_key" character varying(160), "receive_request_key" character varying(160), "is_overdue" boolean NOT NULL DEFAULT false, "return_window_days" integer, "overdue_exception_reason" text, "total_requested_amount" numeric(15,2) NOT NULL DEFAULT '0', "total_received_amount" numeric(15,2) NOT NULL DEFAULT '0', "total_reversed_cost" numeric(15,2) NOT NULL DEFAULT '0', "created_by_user_id" integer, "created_by_name" character varying(150), "submitted_by_user_id" integer, "submitted_by_name" character varying(150), "submitted_at" TIMESTAMP, "approved_by_user_id" integer, "approved_by_name" character varying(150), "approved_at" TIMESTAMP, "rejected_by_user_id" integer, "rejected_by_name" character varying(150), "rejected_at" TIMESTAMP, "reject_reason" text, "received_by_user_id" integer, "received_by_name" character varying(150), "received_at" TIMESTAMP, "receive_note" text, "completed_by_user_id" integer, "completed_by_name" character varying(150), "completed_at" TIMESTAMP, "cancelled_by_user_id" integer, "cancelled_by_name" character varying(150), "cancelled_at" TIMESTAMP, "cancel_reason" text, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_c12cbb52e21791b103c51321b5d" UNIQUE ("return_code"), CONSTRAINT "UQ_7f59bb32508924368125692cd4c" UNIQUE ("request_key"), CONSTRAINT "UQ_2b9464cd5998845e270a879b62d" UNIQUE ("receive_request_key"), CONSTRAINT "CHK_e0507f26efb778c6d589ecbc6b" CHECK ("total_reversed_cost" >= 0), CONSTRAINT "CHK_8106f89b294c6b2c3b5eb2b522" CHECK ("total_received_amount" >= 0), CONSTRAINT "CHK_de3ec11d3b4d42d114f7ad0278" CHECK ("total_requested_amount" >= 0), CONSTRAINT "CHK_d2139588f1eb0bebc836ddcf1f" CHECK ("status" IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'RECEIVED', 'COMPLETED', 'CANCELLED')), CONSTRAINT "PK_7910eebccdade339a4e49fb002f" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_6372eb54e8600566b14709716f" ON "sales_returns" ("customer_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_9350d2223e425f9e1c5061bcd7" ON "sales_returns" ("status", "created_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_c04e1e5787ba86505535564eed" ON "sales_returns" ("sales_order_id", "status")`,
    );

    await queryRunner.query(
      `CREATE TABLE "sales_return_items" ("id" SERIAL NOT NULL, "sales_return_id" integer NOT NULL, "sales_order_item_id" integer, "sales_delivery_id" integer, "sales_delivery_item_id" integer, "issue_group_key" character varying(120) NOT NULL, "product_id" integer, "sku" character varying(100) NOT NULL, "product_name" character varying(255), "unit" character varying(50), "is_combo" boolean NOT NULL DEFAULT false, "requested_quantity" numeric(15,2) NOT NULL, "approved_quantity" numeric(15,2) NOT NULL DEFAULT '0', "received_quantity" numeric(15,2) NOT NULL DEFAULT '0', "quality_status" character varying(30) NOT NULL DEFAULT 'GOOD', "target_warehouse_code" character varying(50) NOT NULL DEFAULT 'KHO_TP', "lot_code" character varying(100), "reason" text, "unit_price" numeric(15,2) NOT NULL DEFAULT '0', "discount_amount" numeric(15,2) NOT NULL DEFAULT '0', "vat_rate" numeric(5,2) NOT NULL DEFAULT '0', "vat_amount" numeric(15,2) NOT NULL DEFAULT '0', "pre_tax_amount" numeric(15,2) NOT NULL DEFAULT '0', "line_total" numeric(15,2) NOT NULL DEFAULT '0', "reversed_cost_amount" numeric(15,2) NOT NULL DEFAULT '0', "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "CHK_064fc2ba1557a17ff7b31e4c68" CHECK ("reversed_cost_amount" >= 0), CONSTRAINT "CHK_a103c5be5a8d9dde10a9e64cb0" CHECK ("line_total" >= 0), CONSTRAINT "CHK_202425e73a854097e0588ccd58" CHECK ("pre_tax_amount" >= 0), CONSTRAINT "CHK_9f58f83ea7b2474ed0c1507ae9" CHECK ("vat_amount" >= 0), CONSTRAINT "CHK_7c366441e3734a0738425522d7" CHECK ("vat_rate" >= 0), CONSTRAINT "CHK_ec93cc345f7b761830e4c92975" CHECK ("discount_amount" >= 0), CONSTRAINT "CHK_3c8bd763a1d2ee90192b61427a" CHECK ("unit_price" >= 0), CONSTRAINT "CHK_0c50b0e04c4e063426dbba9c4b" CHECK ("quality_status" IN ('GOOD', 'DEFECTIVE', 'SCRAP', 'QUARANTINE')), CONSTRAINT "CHK_46cc8edcac18f05aa7fb7ada3b" CHECK ("received_quantity" <= "approved_quantity"), CONSTRAINT "CHK_061a76b93de5e5eaa90d1a83be" CHECK ("approved_quantity" <= "requested_quantity"), CONSTRAINT "CHK_df453ea2d9aaf6a68a9db497ea" CHECK ("received_quantity" >= 0), CONSTRAINT "CHK_1ea61211f6f56bda89eeb7b833" CHECK ("approved_quantity" >= 0), CONSTRAINT "CHK_cc9fe4e45db48c723619b1b688" CHECK ("requested_quantity" > 0), CONSTRAINT "PK_5beda5693c86f5f183d95eae76f" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_e0f42f31749bdcfa5bc9a1087c" ON "sales_return_items" ("issue_group_key")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_44d7c01e12f89b65b5de483fb8" ON "sales_return_items" ("sales_delivery_item_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_982720401e5d773508a486746d" ON "sales_return_items" ("sales_order_item_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_0d4984e821ca7fa71deb0f3490" ON "sales_return_items" ("sales_return_id")`,
    );

    await queryRunner.query(
      `ALTER TABLE "sales_returns" ADD CONSTRAINT "FK_98f1ac998e6535be0d1a7c508ce" FOREIGN KEY ("sales_order_id") REFERENCES "sales_orders"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_returns" ADD CONSTRAINT "FK_6372eb54e8600566b14709716f5" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_return_items" ADD CONSTRAINT "FK_0d4984e821ca7fa71deb0f3490e" FOREIGN KEY ("sales_return_id") REFERENCES "sales_returns"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_return_items" ADD CONSTRAINT "FK_982720401e5d773508a486746d1" FOREIGN KEY ("sales_order_item_id") REFERENCES "sales_order_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_return_items" ADD CONSTRAINT "FK_153076adc09055b399ce9ffb109" FOREIGN KEY ("sales_delivery_id") REFERENCES "sales_deliveries"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_return_items" ADD CONSTRAINT "FK_44d7c01e12f89b65b5de483fb8b" FOREIGN KEY ("sales_delivery_item_id") REFERENCES "sales_delivery_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_return_items" ADD CONSTRAINT "FK_52d257a582e5aa09971b6edbf4e" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );

    await queryRunner.query(
      `ALTER TABLE "sales_return_stock_lines" ADD CONSTRAINT "FK_sales_return_stock_lines_return_id" FOREIGN KEY ("sales_return_id") REFERENCES "sales_returns"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_return_stock_lines" ADD CONSTRAINT "FK_sales_return_stock_lines_return_item_id" FOREIGN KEY ("sales_return_item_id") REFERENCES "sales_return_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "sales_return_stock_lines" DROP CONSTRAINT "FK_sales_return_stock_lines_return_item_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_return_stock_lines" DROP CONSTRAINT "FK_sales_return_stock_lines_return_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_return_items" DROP CONSTRAINT "FK_52d257a582e5aa09971b6edbf4e"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_return_items" DROP CONSTRAINT "FK_44d7c01e12f89b65b5de483fb8b"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_return_items" DROP CONSTRAINT "FK_153076adc09055b399ce9ffb109"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_return_items" DROP CONSTRAINT "FK_982720401e5d773508a486746d1"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_return_items" DROP CONSTRAINT "FK_0d4984e821ca7fa71deb0f3490e"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_returns" DROP CONSTRAINT "FK_6372eb54e8600566b14709716f5"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_returns" DROP CONSTRAINT "FK_98f1ac998e6535be0d1a7c508ce"`,
    );

    await queryRunner.query(
      `DROP INDEX "IDX_0d4984e821ca7fa71deb0f3490"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_982720401e5d773508a486746d"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_44d7c01e12f89b65b5de483fb8"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_e0f42f31749bdcfa5bc9a1087c"`,
    );
    await queryRunner.query(`DROP TABLE "sales_return_items"`);

    await queryRunner.query(
      `DROP INDEX "IDX_c04e1e5787ba86505535564eed"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_9350d2223e425f9e1c5061bcd7"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_6372eb54e8600566b14709716f"`,
    );
    await queryRunner.query(`DROP TABLE "sales_returns"`);
  }
}
