import { MigrationInterface, QueryRunner } from 'typeorm';

export class WarehousesAndInventoryVouchers1795318100000 implements MigrationInterface {
  name = 'WarehousesAndInventoryVouchers1795318100000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "warehouses" (` +
        `"id" SERIAL NOT NULL, ` +
        `"code" character varying(64) NOT NULL, ` +
        `"name" character varying(200) NOT NULL, ` +
        `"type" character varying(40) NOT NULL DEFAULT 'GENERAL', ` +
        `"allowed_types" jsonb NOT NULL DEFAULT '["PRODUCT","MATERIAL"]'::jsonb, ` +
        `"color" character varying(32), ` +
        `"is_system" boolean NOT NULL DEFAULT false, ` +
        `"is_active" boolean NOT NULL DEFAULT true, ` +
        `"sort_order" integer NOT NULL DEFAULT 100, ` +
        `"note" text, ` +
        `"created_by" character varying, ` +
        `"updated_by" character varying, ` +
        `"created_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `"updated_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `CONSTRAINT "UQ_warehouses_code" UNIQUE ("code"), ` +
        `CONSTRAINT "PK_warehouses_id" PRIMARY KEY ("id")` +
      `)`,
    );

    // Seed system warehouses used across existing inventory & automation flows
    await queryRunner.query(
      `INSERT INTO "warehouses" ("code", "name", "type", "allowed_types", "color", "is_system", "is_active", "sort_order", "note") VALUES ` +
        `('KHO_TP', 'Kho Thành Phẩm', 'FINISHED_GOODS', '["PRODUCT"]'::jsonb, 'green', true, true, 1, 'Kho đích mặc định của thành phẩm và giao hàng'), ` +
        `('KHO_BTP', 'Kho Bán Thành Phẩm', 'SEMI_FINISHED', '["PRODUCT"]'::jsonb, 'orange', true, true, 2, 'Kho bán thành phẩm gia công'), ` +
        `('KHO_NPL', 'Kho Nguyên Phụ Liệu', 'RAW_MATERIAL', '["MATERIAL"]'::jsonb, 'blue', true, true, 3, 'Kho nguyên phụ liệu nhập mua và xuất gia công/SX'), ` +
        `('KHO_LOI', 'Kho Hàng Lỗi', 'DEFECTIVE', '["PRODUCT"]'::jsonb, 'red', true, true, 4, 'Kho lưu hàng lỗi chờ xử lý'), ` +
        `('KHO_THANH_LY', 'Kho Thanh Lý', 'LIQUIDATION', '["PRODUCT","MATERIAL"]'::jsonb, 'gray', true, true, 5, 'Kho hàng chờ thanh lý'), ` +
        `('KHO_MAU', 'Kho Hàng Mẫu', 'SAMPLE', '["PRODUCT"]'::jsonb, 'purple', true, true, 6, 'Kho hàng mẫu tách riêng khỏi tồn khả dụng') ` +
      `ON CONFLICT ("code") DO NOTHING`,
    );

    // Preserve any legacy warehouse codes already referenced in inventory_stocks or stock_history
    await queryRunner.query(
      `INSERT INTO "warehouses" ("code", "name", "type", "allowed_types", "color", "is_system", "is_active", "sort_order", "note") ` +
        `SELECT DISTINCT s."warehouse_code", s."warehouse_code", 'GENERAL', '["PRODUCT","MATERIAL"]'::jsonb, 'geekblue', false, true, 50, 'Kho kế thừa từ dữ liệu tồn kho hiện có' ` +
        `FROM "inventory_stocks" s ` +
        `WHERE s."warehouse_code" IS NOT NULL AND btrim(s."warehouse_code") <> '' ` +
        `ON CONFLICT ("code") DO NOTHING`,
    );

    await queryRunner.query(
      `INSERT INTO "warehouses" ("code", "name", "type", "allowed_types", "color", "is_system", "is_active", "sort_order", "note") ` +
        `SELECT DISTINCT h."warehouse", h."warehouse", 'GENERAL', '["PRODUCT","MATERIAL"]'::jsonb, 'geekblue', false, true, 50, 'Kho kế thừa từ nhật ký giao dịch hiện có' ` +
        `FROM "stock_history" h ` +
        `WHERE h."warehouse" IS NOT NULL AND btrim(h."warehouse") <> '' ` +
        `ON CONFLICT ("code") DO NOTHING`,
    );

    await queryRunner.query(
      `CREATE TABLE "inventory_vouchers" (` +
        `"id" SERIAL NOT NULL, ` +
        `"code" character varying(64) NOT NULL, ` +
        `"voucher_type" character varying(24) NOT NULL, ` +
        `"status" character varying(24) NOT NULL DEFAULT 'DRAFT', ` +
        `"warehouse_code" character varying(64) NOT NULL, ` +
        `"effective_date" date NOT NULL, ` +
        `"import_batch_key" character varying(100), ` +
        `"note" text, ` +
        `"created_by" character varying, ` +
        `"created_by_id" integer, ` +
        `"updated_by" character varying, ` +
        `"posted_by" character varying, ` +
        `"posted_by_id" integer, ` +
        `"posted_at" TIMESTAMP, ` +
        `"created_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `"updated_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `CONSTRAINT "CHK_inventory_vouchers_type" CHECK ("voucher_type" IN ('OPENING', 'COUNT')), ` +
        `CONSTRAINT "CHK_inventory_vouchers_status" CHECK ("status" IN ('DRAFT', 'POSTED', 'CANCELLED')), ` +
        `CONSTRAINT "UQ_inventory_vouchers_code" UNIQUE ("code"), ` +
        `CONSTRAINT "UQ_inventory_vouchers_batch_key" UNIQUE ("import_batch_key"), ` +
        `CONSTRAINT "PK_inventory_vouchers_id" PRIMARY KEY ("id")` +
      `)`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_inventory_vouchers_type_status" ON "inventory_vouchers" ("voucher_type", "status")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_inventory_vouchers_warehouse" ON "inventory_vouchers" ("warehouse_code")`,
    );

    await queryRunner.query(
      `CREATE TABLE "inventory_voucher_items" (` +
        `"id" SERIAL NOT NULL, ` +
        `"voucher_id" integer NOT NULL, ` +
        `"warehouse_code" character varying(64) NOT NULL, ` +
        `"item_type" character varying(16) NOT NULL, ` +
        `"item_id" integer NOT NULL, ` +
        `"item_code" character varying(100), ` +
        `"item_name" character varying(255), ` +
        `"unit" character varying(50), ` +
        `"quantity" numeric(15,2) NOT NULL DEFAULT '0', ` +
        `"unit_cost" numeric(15,2) NOT NULL DEFAULT '0', ` +
        `"total_value" numeric(18,2) NOT NULL DEFAULT '0', ` +
        `"book_quantity" numeric(15,2), ` +
        `"counted_quantity" numeric(15,2), ` +
        `"snapshot_at" TIMESTAMP, ` +
        `"note" text, ` +
        `"line_no" integer NOT NULL DEFAULT 1, ` +
        `CONSTRAINT "CHK_inventory_voucher_items_type" CHECK ("item_type" IN ('PRODUCT', 'MATERIAL')), ` +
        `CONSTRAINT "PK_inventory_voucher_items_id" PRIMARY KEY ("id"), ` +
        `CONSTRAINT "FK_inventory_voucher_items_voucher" FOREIGN KEY ("voucher_id") REFERENCES "inventory_vouchers"("id") ON DELETE CASCADE` +
      `)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_inventory_voucher_items_unique_line" ON "inventory_voucher_items" ("voucher_id", "warehouse_code", "item_type", "item_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_inventory_voucher_items_unique_line"`);
    await queryRunner.query(`DROP TABLE "inventory_voucher_items"`);
    await queryRunner.query(`DROP INDEX "IDX_inventory_vouchers_warehouse"`);
    await queryRunner.query(`DROP INDEX "IDX_inventory_vouchers_type_status"`);
    await queryRunner.query(`DROP TABLE "inventory_vouchers"`);
    await queryRunner.query(`DROP TABLE "warehouses"`);
  }
}
