import { MigrationInterface, QueryRunner } from 'typeorm';

export class InvReview2ConstraintsAndLinks1795318650000 implements MigrationInterface {
  name = 'InvReview2ConstraintsAndLinks1795318650000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. C1: Direct order / PFO links on goods_receipts and goods_receipt_items
    await queryRunner.query(
      `ALTER TABLE "goods_receipts" ` +
        `ADD COLUMN IF NOT EXISTS "pfo_id" integer, ` +
        `ADD COLUMN IF NOT EXISTS "production_order_id" integer`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_goods_receipts_pfo_id" ON "goods_receipts" ("pfo_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_goods_receipts_production_order_id" ON "goods_receipts" ("production_order_id")`,
    );

    await queryRunner.query(
      `ALTER TABLE "goods_receipt_items" ` +
        `ADD COLUMN IF NOT EXISTS "production_order_id" integer, ` +
        `ADD COLUMN IF NOT EXISTS "allocated_quantity" numeric(15,2) NOT NULL DEFAULT '0'`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_goods_receipt_items_production_order_id" ON "goods_receipt_items" ("production_order_id")`,
    );
    await queryRunner.query(
      `DO $$ BEGIN ` +
        `ALTER TABLE "goods_receipt_items" ADD CONSTRAINT "CHK_goods_receipt_items_allocated" ` +
        `CHECK ("allocated_quantity" >= 0 AND "allocated_quantity" <= "quantity"); ` +
      `EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
    );

    // 2. C2 & C10: Per-line receipt allocations with unique (production_order_id, goods_receipt_item_id)
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "production_order_receipt_allocations" (` +
        `"id" SERIAL NOT NULL, ` +
        `"production_order_id" integer NOT NULL, ` +
        `"goods_receipt_id" integer NOT NULL, ` +
        `"goods_receipt_item_id" integer NOT NULL, ` +
        `"product_id" integer NOT NULL, ` +
        `"allocated_quantity" numeric(15,2) NOT NULL, ` +
        `"created_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `CONSTRAINT "CHK_prod_order_receipt_alloc_qty" CHECK ("allocated_quantity" > 0), ` +
        `CONSTRAINT "PK_prod_order_receipt_alloc_id" PRIMARY KEY ("id"), ` +
        `CONSTRAINT "FK_prod_order_receipt_alloc_order" FOREIGN KEY ("production_order_id") REFERENCES "production_orders"("id") ON DELETE CASCADE, ` +
        `CONSTRAINT "FK_prod_order_receipt_alloc_receipt" FOREIGN KEY ("goods_receipt_id") REFERENCES "goods_receipts"("id") ON DELETE CASCADE, ` +
        `CONSTRAINT "FK_prod_order_receipt_alloc_item" FOREIGN KEY ("goods_receipt_item_id") REFERENCES "goods_receipt_items"("id") ON DELETE CASCADE` +
      `)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_prod_order_receipt_alloc" ` +
        `ON "production_order_receipt_allocations" ("production_order_id", "goods_receipt_item_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_prod_order_receipt_alloc_order" ON "production_order_receipt_allocations" ("production_order_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_prod_order_receipt_alloc_receipt" ON "production_order_receipt_allocations" ("goods_receipt_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_prod_order_receipt_alloc_item" ON "production_order_receipt_allocations" ("goods_receipt_item_id")`,
    );

    // 3. C3: Per-line goods issue allocations with unique (production_order_id, goods_issue_item_id)
    await queryRunner.query(
      `ALTER TABLE "goods_issue_items" ` +
        `ADD COLUMN IF NOT EXISTS "allocated_quantity" numeric(15,2) NOT NULL DEFAULT '0'`,
    );
    await queryRunner.query(
      `DO $$ BEGIN ` +
        `ALTER TABLE "goods_issue_items" ADD CONSTRAINT "CHK_goods_issue_items_allocated" ` +
        `CHECK ("allocated_quantity" >= 0 AND "allocated_quantity" <= "quantity"); ` +
      `EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
    );

    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "production_order_issue_allocations" (` +
        `"id" SERIAL NOT NULL, ` +
        `"production_order_id" integer NOT NULL, ` +
        `"goods_issue_id" integer NOT NULL, ` +
        `"goods_issue_item_id" integer NOT NULL, ` +
        `"material_id" integer NOT NULL, ` +
        `"supplier_id" integer, ` +
        `"allocated_quantity" numeric(15,2) NOT NULL, ` +
        `"created_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `CONSTRAINT "CHK_prod_order_issue_alloc_qty" CHECK ("allocated_quantity" > 0), ` +
        `CONSTRAINT "PK_prod_order_issue_alloc_id" PRIMARY KEY ("id"), ` +
        `CONSTRAINT "FK_prod_order_issue_alloc_order" FOREIGN KEY ("production_order_id") REFERENCES "production_orders"("id") ON DELETE CASCADE, ` +
        `CONSTRAINT "FK_prod_order_issue_alloc_issue" FOREIGN KEY ("goods_issue_id") REFERENCES "goods_issues"("id") ON DELETE CASCADE, ` +
        `CONSTRAINT "FK_prod_order_issue_alloc_item" FOREIGN KEY ("goods_issue_item_id") REFERENCES "goods_issue_items"("id") ON DELETE CASCADE` +
      `)`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_prod_order_issue_alloc" ` +
        `ON "production_order_issue_allocations" ("production_order_id", "goods_issue_item_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_prod_order_issue_alloc_order" ON "production_order_issue_allocations" ("production_order_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_prod_order_issue_alloc_issue" ON "production_order_issue_allocations" ("goods_issue_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_prod_order_issue_alloc_item" ON "production_order_issue_allocations" ("goods_issue_item_id")`,
    );

    // 4. T1: Backfill any legacy voucher warehouse codes and add FK constraints to warehouses(code)
    await queryRunner.query(
      `INSERT INTO "warehouses" ("code", "name", "type", "allowed_types", "color", "is_system", "is_active", "sort_order", "note") ` +
        `SELECT DISTINCT v."warehouse_code", v."warehouse_code", 'GENERAL', '["PRODUCT","MATERIAL"]'::jsonb, 'geekblue', false, true, 50, 'Kho kế thừa từ phiếu kho hiện có' ` +
        `FROM "inventory_vouchers" v ` +
        `WHERE v."warehouse_code" IS NOT NULL AND btrim(v."warehouse_code") <> '' ` +
        `ON CONFLICT ("code") DO NOTHING`,
    );
    await queryRunner.query(
      `INSERT INTO "warehouses" ("code", "name", "type", "allowed_types", "color", "is_system", "is_active", "sort_order", "note") ` +
        `SELECT DISTINCT vi."warehouse_code", vi."warehouse_code", 'GENERAL', '["PRODUCT","MATERIAL"]'::jsonb, 'geekblue', false, true, 50, 'Kho kế thừa từ dòng phiếu kho hiện có' ` +
        `FROM "inventory_voucher_items" vi ` +
        `WHERE vi."warehouse_code" IS NOT NULL AND btrim(vi."warehouse_code") <> '' ` +
        `ON CONFLICT ("code") DO NOTHING`,
    );
    await queryRunner.query(
      `DO $$ BEGIN ` +
        `ALTER TABLE "inventory_vouchers" ADD CONSTRAINT "FK_inventory_vouchers_warehouse" ` +
        `FOREIGN KEY ("warehouse_code") REFERENCES "warehouses"("code") ON UPDATE CASCADE ON DELETE RESTRICT; ` +
      `EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
    );
    await queryRunner.query(
      `DO $$ BEGIN ` +
        `ALTER TABLE "inventory_voucher_items" ADD CONSTRAINT "FK_inventory_voucher_items_warehouse" ` +
        `FOREIGN KEY ("warehouse_code") REFERENCES "warehouses"("code") ON UPDATE CASCADE ON DELETE RESTRICT; ` +
      `EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
    );

    // 5. C1 legacy backfill: attach non-PO receipt items ONLY when exact token match + product match resolves to exactly 1 production order
    await queryRunner.query(
      `WITH exact_matches AS ( ` +
        `SELECT gri.id AS gri_id, po.id AS po_id ` +
        `FROM "goods_receipt_items" gri ` +
        `JOIN "goods_receipts" r ON r.id = gri.receipt_id ` +
        `JOIN "production_orders" po ON gri.product_id = po.product_id ` +
        `WHERE r.po_id IS NULL ` +
          `AND r.production_order_id IS NULL ` +
          `AND gri.production_order_id IS NULL ` +
          `AND r.note IS NOT NULL ` +
          `AND po.code IS NOT NULL AND btrim(po.code) <> '' ` +
          `AND r.note ~* ('(^|[^A-Za-z0-9_-])' || regexp_replace(po.code, '([.^$*+?()\\[\\]{}|\\\\])', '\\\\\\1', 'g') || '([^A-Za-z0-9_-]|$)') ` +
      `), unambiguous AS ( ` +
        `SELECT gri_id, MIN(po_id) AS po_id ` +
        `FROM exact_matches ` +
        `GROUP BY gri_id ` +
        `HAVING COUNT(*) = 1 ` +
      `) ` +
      `UPDATE "goods_receipt_items" gri ` +
      `SET "production_order_id" = u.po_id ` +
      `FROM unambiguous u ` +
      `WHERE gri.id = u.gri_id`,
    );
    await queryRunner.query(
      `WITH receipt_orders AS ( ` +
        `SELECT gri.receipt_id, MIN(gri.production_order_id) AS po_id ` +
        `FROM "goods_receipt_items" gri ` +
        `JOIN "goods_receipts" r ON r.id = gri.receipt_id ` +
        `WHERE r.po_id IS NULL AND r.production_order_id IS NULL ` +
        `GROUP BY gri.receipt_id ` +
        `HAVING COUNT(*) = COUNT(gri.production_order_id) AND COUNT(DISTINCT gri.production_order_id) = 1 ` +
      `) ` +
      `UPDATE "goods_receipts" r ` +
      `SET "production_order_id" = ro.po_id ` +
      `FROM receipt_orders ro ` +
      `WHERE r.id = ro.receipt_id`,
    );

    // Backfill only receipt/SKU groups whose known claims fit the received quantity.
    // The overlap of cumulative quantity ranges splits claims across receipt lines.
    await queryRunner.query(`
      WITH claims AS (
        SELECT id AS order_id, completion_receipt_id AS receipt_id, product_id,
               actual_received_quantity AS qty
        FROM production_orders
        WHERE completion_receipt_id IS NOT NULL
      ), claim_totals AS (
        SELECT receipt_id, product_id, SUM(qty) AS qty
        FROM claims
        GROUP BY receipt_id, product_id
        HAVING BOOL_AND(COALESCE(qty > 0, false))
      ), lines AS (
        SELECT item.id, item.receipt_id, item.product_id, item.quantity,
               COALESCE(item.production_order_id, receipt.production_order_id) AS linked_order_id,
               SUM(item.quantity) OVER (
                 PARTITION BY item.receipt_id, item.product_id ORDER BY item.id
               ) AS qty_end
        FROM goods_receipt_items item
        JOIN goods_receipts receipt ON receipt.id = item.receipt_id
        WHERE item.quantity > 0 AND receipt.status = 'COMPLETED'
      ), capacity AS (
        SELECT receipt_id, product_id, MAX(qty_end) AS qty
        FROM lines
        GROUP BY receipt_id, product_id
      ), ranges AS (
        SELECT claims.*,
               SUM(claims.qty) OVER (
                 PARTITION BY claims.receipt_id, claims.product_id ORDER BY claims.order_id
               ) AS qty_end
        FROM claims
        JOIN claim_totals USING (receipt_id, product_id)
        JOIN capacity USING (receipt_id, product_id)
        WHERE claim_totals.qty <= capacity.qty
      ), proposed AS (
        SELECT ranges.order_id, lines.receipt_id, lines.id AS item_id, lines.product_id,
               lines.linked_order_id,
               LEAST(ranges.qty_end, lines.qty_end) -
                 GREATEST(ranges.qty_end - ranges.qty, lines.qty_end - lines.quantity) AS qty
        FROM ranges JOIN lines USING (receipt_id, product_id)
      )
      INSERT INTO production_order_receipt_allocations
        (production_order_id, goods_receipt_id, goods_receipt_item_id, product_id, allocated_quantity)
      SELECT order_id, receipt_id, item_id, product_id, qty
      FROM proposed p
      WHERE p.qty > 0 AND NOT EXISTS (
        SELECT 1 FROM proposed other
        WHERE other.receipt_id = p.receipt_id AND other.product_id = p.product_id
          AND other.qty > 0 AND other.linked_order_id <> other.order_id
      )
      ON CONFLICT (production_order_id, goods_receipt_item_id) DO NOTHING
    `);
    await queryRunner.query(
      `UPDATE "goods_receipt_items" gri ` +
      `SET "allocated_quantity" = sub.total_alloc ` +
      `FROM ( ` +
        `SELECT goods_receipt_item_id, SUM(allocated_quantity) AS total_alloc ` +
        `FROM "production_order_receipt_allocations" ` +
        `GROUP BY goods_receipt_item_id ` +
      `) sub ` +
      `WHERE gri.id = sub.goods_receipt_item_id`,
    );

    // 7. C3 backfill: populate issue allocations for direct-order confirmed goods issues
    await queryRunner.query(
      `INSERT INTO "production_order_issue_allocations" ` +
        `("production_order_id", "goods_issue_id", "goods_issue_item_id", "material_id", "supplier_id", "allocated_quantity") ` +
        `SELECT gi.production_order_id, gi.id, gii.id, gii.material_id, COALESCE(gii.supplier_id, gi.supplier_id), gii.quantity ` +
        `FROM "goods_issues" gi ` +
        `JOIN "goods_issue_items" gii ON gii.issue_id = gi.id ` +
        `JOIN "production_orders" po ON po.id = gi.production_order_id ` +
        `WHERE gi.production_order_id IS NOT NULL ` +
          `AND gi.status IN ('CONFIRMED', 'DELIVERED') ` +
          `AND gii.material_id IS NOT NULL ` +
          `AND gii.quantity > 0 ` +
        `ON CONFLICT ("production_order_id", "goods_issue_item_id") DO NOTHING`,
    );
    await queryRunner.query(
      `UPDATE "goods_issue_items" gii ` +
      `SET "allocated_quantity" = LEAST(gii.quantity, sub.total_alloc) ` +
      `FROM ( ` +
        `SELECT goods_issue_item_id, SUM(allocated_quantity) AS total_alloc ` +
        `FROM "production_order_issue_allocations" ` +
        `GROUP BY goods_issue_item_id ` +
      `) sub ` +
      `WHERE gii.id = sub.goods_issue_item_id`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "inventory_voucher_items" DROP CONSTRAINT IF EXISTS "FK_inventory_voucher_items_warehouse"`,
    );
    await queryRunner.query(
      `ALTER TABLE "inventory_vouchers" DROP CONSTRAINT IF EXISTS "FK_inventory_vouchers_warehouse"`,
    );

    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_prod_order_issue_alloc_item"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_prod_order_issue_alloc_issue"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_prod_order_issue_alloc_order"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_prod_order_issue_alloc"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "production_order_issue_allocations"`);
    await queryRunner.query(
      `ALTER TABLE "goods_issue_items" DROP CONSTRAINT IF EXISTS "CHK_goods_issue_items_allocated"`,
    );
    await queryRunner.query(
      `ALTER TABLE "goods_issue_items" DROP COLUMN IF EXISTS "allocated_quantity"`,
    );

    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_prod_order_receipt_alloc_item"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_prod_order_receipt_alloc_receipt"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_prod_order_receipt_alloc_order"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_prod_order_receipt_alloc"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "production_order_receipt_allocations"`);
    await queryRunner.query(
      `ALTER TABLE "goods_receipt_items" DROP CONSTRAINT IF EXISTS "CHK_goods_receipt_items_allocated"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_goods_receipt_items_production_order_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "goods_receipt_items" DROP COLUMN IF EXISTS "allocated_quantity", DROP COLUMN IF EXISTS "production_order_id"`,
    );

    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_goods_receipts_production_order_id"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_goods_receipts_pfo_id"`);
    await queryRunner.query(
      `ALTER TABLE "goods_receipts" DROP COLUMN IF EXISTS "production_order_id", DROP COLUMN IF EXISTS "pfo_id"`,
    );
  }
}
