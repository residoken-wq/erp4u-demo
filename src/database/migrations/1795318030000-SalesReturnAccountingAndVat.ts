import { MigrationInterface, QueryRunner } from 'typeorm';

export class SalesReturnAccountingAndVat1795318030000 implements MigrationInterface {
  name = 'SalesReturnAccountingAndVat1795318030000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "sales_return_settlements" ("id" SERIAL NOT NULL, "sales_return_id" integer NOT NULL, "sales_order_id" integer NOT NULL, "settlement_type" character varying(30) NOT NULL, "payment_method" character varying(60) NOT NULL DEFAULT 'ORIGINAL', "original_transaction_id" integer, "refund_transaction_id" integer, "customer_credit_id" integer, "amount" numeric(15,2) NOT NULL DEFAULT '0', "receivable_offset_amount" numeric(15,2) NOT NULL DEFAULT '0', "status" character varying(30) NOT NULL DEFAULT 'SETTLED', "idempotency_key" character varying(180), "request_key" character varying(160), "note" text, "settled_by_user_id" integer, "settled_by_name" character varying(150), "settled_at" TIMESTAMP, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_e54ad3eda12bc60bde91de0a624" UNIQUE ("idempotency_key"), CONSTRAINT "CHK_b613205bd99ebaf30418c4d977" CHECK ("receivable_offset_amount" >= 0), CONSTRAINT "CHK_a2427ae4a8bcb9eece21ad5bc3" CHECK ("amount" >= 0), CONSTRAINT "CHK_be79acea7992517769a4a97459" CHECK ("status" IN ('PENDING', 'SETTLED', 'CANCELLED')), CONSTRAINT "CHK_309bb2e64cd9253a173ca4bebb" CHECK ("settlement_type" IN ('REFUND', 'CREDIT', 'RECEIVABLE_OFFSET')), CONSTRAINT "PK_1716b66555f1ea8f435f2101122" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_493d431bebde7223a41ce2d906" ON "sales_return_settlements" ("original_transaction_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_b30d1fce89e865794d7c482161" ON "sales_return_settlements" ("sales_order_id", "status")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_87062bb04fe03ffdaf09630fd5" ON "sales_return_settlements" ("sales_return_id")`,
    );

    await queryRunner.query(
      `CREATE TABLE "sales_return_vat_links" ("id" SERIAL NOT NULL, "sales_return_id" integer NOT NULL, "sales_order_id" integer NOT NULL, "original_ikey" character varying(120) NOT NULL, "original_invoice_no" character varying(80), "original_invoice_status" integer NOT NULL DEFAULT '0', "link_type" character varying(30) NOT NULL DEFAULT 'ISSUED', "handling_status" character varying(40) NOT NULL DEFAULT 'NEEDS_ACTION', "action_type" character varying(30), "adjustment_ikey" character varying(120), "adjustment_invoice_no" character varying(80), "adjustment_lookup_code" character varying(120), "adjustment_link_view" text, "returned_pre_tax_amount" numeric(15,2) NOT NULL DEFAULT '0', "returned_vat_amount" numeric(15,2) NOT NULL DEFAULT '0', "returned_total_amount" numeric(15,2) NOT NULL DEFAULT '0', "link_key" character varying(180) NOT NULL, "sync_error" text, "note" text, "handled_by_user_id" integer, "handled_by_name" character varying(150), "handled_at" TIMESTAMP, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_b463ef40b3d32800afe1d34bf0f" UNIQUE ("link_key"), CONSTRAINT "CHK_576d0e41ecc14e4cbf9440b3b2" CHECK ("returned_total_amount" >= 0), CONSTRAINT "CHK_e568c26f7cb56817815eca92ed" CHECK ("returned_vat_amount" >= 0), CONSTRAINT "CHK_1c852a76b071277f8c000466f9" CHECK ("returned_pre_tax_amount" >= 0), CONSTRAINT "CHK_71ef99aac9d7a96648d4457098" CHECK ("action_type" IS NULL OR "action_type" IN ('ADJUSTMENT', 'REPLACEMENT', 'DELETE_DRAFT', 'RECREATE_DRAFT', 'NOT_APPLICABLE')), CONSTRAINT "CHK_bad640f167509b7360c2adc96c" CHECK ("handling_status" IN ('NEEDS_ACTION', 'DRAFT_NEEDS_UPDATE', 'WAITING_SYNC', 'RESOLVED', 'NOT_APPLICABLE')), CONSTRAINT "CHK_bb3411e63dd5622ae440c727f4" CHECK ("link_type" IN ('ISSUED', 'DRAFT')), CONSTRAINT "PK_da14ea88329056c77b9f36b9a8a" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_2846fc6d9b18e1bfea995c24c2" ON "sales_return_vat_links" ("sales_order_id", "handling_status")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_26fe803acad93e14ee59d2ef86" ON "sales_return_vat_links" ("sales_return_id")`,
    );

    await queryRunner.query(
      `ALTER TABLE "sales_return_settlements" ADD CONSTRAINT "FK_87062bb04fe03ffdaf09630fd5d" FOREIGN KEY ("sales_return_id") REFERENCES "sales_returns"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_return_settlements" ADD CONSTRAINT "FK_a1986fdcee9073e84a22d5c93fd" FOREIGN KEY ("sales_order_id") REFERENCES "sales_orders"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_return_vat_links" ADD CONSTRAINT "FK_26fe803acad93e14ee59d2ef86d" FOREIGN KEY ("sales_return_id") REFERENCES "sales_returns"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_return_vat_links" ADD CONSTRAINT "FK_53fec7f28c6fa20d487290ccc6e" FOREIGN KEY ("sales_order_id") REFERENCES "sales_orders"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "sales_return_vat_links" DROP CONSTRAINT "FK_53fec7f28c6fa20d487290ccc6e"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_return_vat_links" DROP CONSTRAINT "FK_26fe803acad93e14ee59d2ef86d"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_return_settlements" DROP CONSTRAINT "FK_a1986fdcee9073e84a22d5c93fd"`,
    );
    await queryRunner.query(
      `ALTER TABLE "sales_return_settlements" DROP CONSTRAINT "FK_87062bb04fe03ffdaf09630fd5d"`,
    );

    await queryRunner.query(
      `DROP INDEX "IDX_26fe803acad93e14ee59d2ef86"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_2846fc6d9b18e1bfea995c24c2"`,
    );
    await queryRunner.query(`DROP TABLE "sales_return_vat_links"`);

    await queryRunner.query(
      `DROP INDEX "IDX_87062bb04fe03ffdaf09630fd5"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_b30d1fce89e865794d7c482161"`,
    );
    await queryRunner.query(
      `DROP INDEX "IDX_493d431bebde7223a41ce2d906"`,
    );
    await queryRunner.query(`DROP TABLE "sales_return_settlements"`);
  }
}
