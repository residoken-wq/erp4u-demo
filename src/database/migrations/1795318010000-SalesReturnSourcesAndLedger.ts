import { MigrationInterface, QueryRunner } from 'typeorm';

export class SalesReturnSourcesAndLedger1795318010000
  implements MigrationInterface
{
  name = 'SalesReturnSourcesAndLedger1795318010000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "sales_issue_allocations" (` +
        `"id" SERIAL NOT NULL, ` +
        `"allocation_key" character varying(160) NOT NULL, ` +
        `"issue_group_key" character varying(120), ` +
        `"sales_order_id" integer NOT NULL, ` +
        `"sales_order_item_id" integer, ` +
        `"sales_delivery_id" integer, ` +
        `"sales_delivery_item_id" integer, ` +
        `"source_type" character varying(30) NOT NULL DEFAULT 'DELIVERY', ` +
        `"sold_sku" character varying(100) NOT NULL, ` +
        `"sold_product_id" integer, ` +
        `"component_product_id" integer, ` +
        `"component_sku" character varying(100) NOT NULL, ` +
        `"is_combo_component" boolean NOT NULL DEFAULT false, ` +
        `"combo_ratio" numeric(15,4) NOT NULL DEFAULT '1', ` +
        `"sold_quantity" numeric(15,2) NOT NULL, ` +
        `"component_quantity" numeric(15,2) NOT NULL, ` +
        `"warehouse_code" character varying(50) NOT NULL DEFAULT 'KHO_TP', ` +
        `"lot_code" character varying(100), ` +
        `"stock_history_id" integer, ` +
        `"sold_unit_cost" numeric(15,2) NOT NULL DEFAULT '0', ` +
        `"component_unit_cost" numeric(15,4) NOT NULL DEFAULT '0', ` +
        `"allocated_cost_total" numeric(15,2) NOT NULL DEFAULT '0', ` +
        `"reconciliation_status" character varying(30) NOT NULL DEFAULT 'MATCHED', ` +
        `"reconciliation_note" text, ` +
        `"created_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `"updated_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `CONSTRAINT "UQ_8973bc588d2a5e59a551e6e9331" UNIQUE ("allocation_key"), ` +
        `CONSTRAINT "CHK_d4126460c642e8fbf0ec4d78c4" CHECK ("reconciliation_status" IN ('MATCHED', 'NEEDS_RECONCILIATION', 'RECONCILED')), ` +
        `CONSTRAINT "CHK_d8a2cbc3060da988bc24ade013" CHECK ("source_type" IN ('DELIVERY', 'POS', 'LEGACY_BACKFILL')), ` +
        `CONSTRAINT "CHK_34dd6cad1a1897dfa9a100e250" CHECK ("allocated_cost_total" >= 0), ` +
        `CONSTRAINT "CHK_f51e0be0862902711475368a5b" CHECK ("combo_ratio" > 0), ` +
        `CONSTRAINT "CHK_e30853313c28a2782aeac947f1" CHECK ("component_quantity" > 0), ` +
        `CONSTRAINT "CHK_82560f5578730c068fe16103e9" CHECK ("sold_quantity" > 0), ` +
        `CONSTRAINT "PK_f3a4b8089bf6ae4cf7c421df297" PRIMARY KEY ("id")` +
        `)`,
    );

    await queryRunner.query(
      `CREATE INDEX "IDX_265447c816572262b0b5d67a51" ON "sales_issue_allocations" ("issue_group_key") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_ff3bb3942ec59cb2add37d0e63" ON "sales_issue_allocations" ("stock_history_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_364b9788cbd00f93742676a3c8" ON "sales_issue_allocations" ("component_product_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_d9ff05621a0c3da51325f4426e" ON "sales_issue_allocations" ("sales_delivery_item_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_f9f5743538bb0ce5cbf2a2c603" ON "sales_issue_allocations" ("sales_delivery_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_84d7e1c85a16e626a59bf60614" ON "sales_issue_allocations" ("sales_order_item_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_647278fa4043ac65b4f3daf930" ON "sales_issue_allocations" ("sales_order_id", "reconciliation_status") `,
    );

    await queryRunner.query(
      `CREATE TABLE "sales_return_stock_lines" (` +
        `"id" SERIAL NOT NULL, ` +
        `"sales_order_id" integer NOT NULL, ` +
        `"sales_return_id" integer, ` +
        `"sales_return_item_id" integer, ` +
        `"issue_allocation_id" integer NOT NULL, ` +
        `"product_id" integer, ` +
        `"sku" character varying(100) NOT NULL, ` +
        `"sold_quantity_equivalent" numeric(15,2) NOT NULL, ` +
        `"component_quantity" numeric(15,2) NOT NULL, ` +
        `"ledger_status" character varying(30) NOT NULL DEFAULT 'RECEIVED', ` +
        `"target_warehouse_code" character varying(50) NOT NULL DEFAULT 'KHO_TP', ` +
        `"lot_code" character varying(100), ` +
        `"quality_status" character varying(30) NOT NULL DEFAULT 'GOOD', ` +
        `"stock_history_id" integer, ` +
        `"reversed_cost_amount" numeric(15,2) NOT NULL DEFAULT '0', ` +
        `"note" text, ` +
        `"created_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `"updated_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `CONSTRAINT "CHK_f9818c96c19a5bdc167dab01c8" CHECK ("quality_status" IN ('GOOD', 'DEFECTIVE', 'SCRAP', 'QUARANTINE')), ` +
        `CONSTRAINT "CHK_ca876f6e4b78a08a678ce51dfd" CHECK ("ledger_status" IN ('RESERVED', 'RECEIVED', 'RELEASED', 'CANCELLED')), ` +
        `CONSTRAINT "CHK_de8848b57e7aa7c47afbe0e512" CHECK ("reversed_cost_amount" >= 0), ` +
        `CONSTRAINT "CHK_ac5b26dfa9df0dcde88af28390" CHECK ("component_quantity" > 0), ` +
        `CONSTRAINT "CHK_9ef3f2933698dc9bc2bb1101ca" CHECK ("sold_quantity_equivalent" > 0), ` +
        `CONSTRAINT "PK_34691469be494eec552e6ac3bfa" PRIMARY KEY ("id")` +
        `)`,
    );

    await queryRunner.query(
      `CREATE INDEX "IDX_59306c27d330ae543b9c5cff4d" ON "sales_return_stock_lines" ("stock_history_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_a9df3a11d62530dd11f57a638b" ON "sales_return_stock_lines" ("sales_return_item_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_e9506f4425057a92d758d974ac" ON "sales_return_stock_lines" ("sales_return_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_24ccd4bffc05d6fe3da092831f" ON "sales_return_stock_lines" ("issue_allocation_id", "ledger_status") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_508c70aebb46ba23b062b9ca36" ON "sales_return_stock_lines" ("sales_order_id", "ledger_status") `,
    );

    await queryRunner.query(
      `ALTER TABLE "sales_issue_allocations" ADD CONSTRAINT "FK_2c11e8fdd487e98244301797ea7" FOREIGN KEY ("sales_order_id") REFERENCES "sales_orders"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_issue_allocations" ADD CONSTRAINT "FK_84d7e1c85a16e626a59bf606144" FOREIGN KEY ("sales_order_item_id") REFERENCES "sales_order_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_issue_allocations" ADD CONSTRAINT "FK_f9f5743538bb0ce5cbf2a2c603a" FOREIGN KEY ("sales_delivery_id") REFERENCES "sales_deliveries"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_issue_allocations" ADD CONSTRAINT "FK_d9ff05621a0c3da51325f4426e7" FOREIGN KEY ("sales_delivery_item_id") REFERENCES "sales_delivery_items"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_issue_allocations" ADD CONSTRAINT "FK_d69617fe45ff5ec61b850b12ee6" FOREIGN KEY ("sold_product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_issue_allocations" ADD CONSTRAINT "FK_364b9788cbd00f93742676a3c8f" FOREIGN KEY ("component_product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );

    await queryRunner.query(
      `ALTER TABLE "sales_return_stock_lines" ADD CONSTRAINT "FK_7e976444f6cf961401e74a57158" FOREIGN KEY ("sales_order_id") REFERENCES "sales_orders"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_return_stock_lines" ADD CONSTRAINT "FK_2d075d8ddc60a06e7f1069965ec" FOREIGN KEY ("issue_allocation_id") REFERENCES "sales_issue_allocations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_return_stock_lines" ADD CONSTRAINT "FK_7af4b9be3344b3ee8103d97ff14" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "sales_return_stock_lines" DROP CONSTRAINT "FK_7af4b9be3344b3ee8103d97ff14"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_return_stock_lines" DROP CONSTRAINT "FK_2d075d8ddc60a06e7f1069965ec"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_return_stock_lines" DROP CONSTRAINT "FK_7e976444f6cf961401e74a57158"`,
    );

    await queryRunner.query(
      `ALTER TABLE "sales_issue_allocations" DROP CONSTRAINT "FK_364b9788cbd00f93742676a3c8f"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_issue_allocations" DROP CONSTRAINT "FK_d69617fe45ff5ec61b850b12ee6"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_issue_allocations" DROP CONSTRAINT "FK_d9ff05621a0c3da51325f4426e7"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_issue_allocations" DROP CONSTRAINT "FK_f9f5743538bb0ce5cbf2a2c603a"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_issue_allocations" DROP CONSTRAINT "FK_84d7e1c85a16e626a59bf606144"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_issue_allocations" DROP CONSTRAINT "FK_2c11e8fdd487e98244301797ea7"`,
    );

    await queryRunner.query(
      `DROP INDEX "IDX_508c70aebb46ba23b062b9ca36"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_24ccd4bffc05d6fe3da092831f"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_e9506f4425057a92d758d974ac"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_a9df3a11d62530dd11f57a638b"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_59306c27d330ae543b9c5cff4d"`,
    );
    await queryRunner.query(`DROP TABLE "sales_return_stock_lines"`);

    await queryRunner.query(
      `DROP INDEX "IDX_647278fa4043ac65b4f3daf930"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_84d7e1c85a16e626a59bf60614"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_f9f5743538bb0ce5cbf2a2c603"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_d9ff05621a0c3da51325f4426e"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_364b9788cbd00f93742676a3c8"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_ff3bb3942ec59cb2add37d0e63"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_265447c816572262b0b5d67a51"`,
    );
    await queryRunner.query(`DROP TABLE "sales_issue_allocations"`);
  }
}
