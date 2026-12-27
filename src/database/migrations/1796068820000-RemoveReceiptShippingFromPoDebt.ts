import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration dữ liệu cũ: gỡ phí vận chuyển phiếu nhập kho (goods_receipts.shipping_fee)
 * đã bị confirmReceipt cộng vào:
 * - goods_receipts.payable_amount (khi khác NULL)
 * - purchase_orders.total_amount (và tính lại tổng PO gộp cha từ các PO con chưa huỷ)
 * - suppliers.debt
 *
 * Lưu bảng sao lưu po_ship_legacy_backup để hỗ trợ kiểm tra và down() khôi phục.
 * Không đụng vat_basis, giá vốn tồn kho hay allocateShippingFee.
 */
export class RemoveReceiptShippingFromPoDebt1796068820000 implements MigrationInterface {
  name = 'RemoveReceiptShippingFromPoDebt1796068820000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "po_ship_legacy_backup" (` +
        `"id" SERIAL NOT NULL, ` +
        `"table_name" character varying(64) NOT NULL, ` +
        `"record_id" integer NOT NULL, ` +
        `"column_name" character varying(64) NOT NULL, ` +
        `"old_value" numeric NOT NULL, ` +
        `"new_value" numeric NOT NULL, ` +
        `"shipping_delta" numeric NOT NULL DEFAULT '0', ` +
        `"skipped" boolean NOT NULL DEFAULT false, ` +
        `"created_at" TIMESTAMP NOT NULL DEFAULT now(), ` +
        `CONSTRAINT "UQ_po_ship_legacy_backup_target" UNIQUE ("table_name", "record_id", "column_name"), ` +
        `CONSTRAINT "PK_po_ship_legacy_backup_id" PRIMARY KEY ("id")` +
        `)`,
    );

    const existing = await queryRunner.query(
      `SELECT 1 FROM "po_ship_legacy_backup" LIMIT 1`,
    );
    if (Array.isArray(existing) && existing.length > 0) {
      return;
    }

    // 1. Gỡ ship khỏi goods_receipts.payable_amount (chỉ bản ghi đã chốt payable_amount IS NOT NULL)
    // Code cũ từ #355 cộng Math.round(shipping_fee) theo từng PNK nên dùng ROUND(COALESCE(shipping_fee, 0)).
    await queryRunner.query(`
      WITH receipt_targets AS (
        SELECT
          gr."id" AS receipt_id,
          gr."payable_amount" AS old_value,
          ROUND(COALESCE(gr."shipping_fee", 0)) AS shipping_delta,
          (gr."payable_amount" - ROUND(COALESCE(gr."shipping_fee", 0)) < 0) AS would_be_negative
        FROM "goods_receipts" gr
        WHERE gr."status" = 'COMPLETED'
          AND ROUND(COALESCE(gr."shipping_fee", 0)) > 0
          AND gr."po_id" IS NOT NULL
          AND gr."payable_amount" IS NOT NULL
      ),
      backed_up AS (
        INSERT INTO "po_ship_legacy_backup" (
          "table_name", "record_id", "column_name",
          "old_value", "new_value", "shipping_delta", "skipped"
        )
        SELECT
          'goods_receipts',
          rt.receipt_id,
          'payable_amount',
          rt.old_value,
          CASE
            WHEN rt.would_be_negative THEN rt.old_value
            ELSE GREATEST(0, rt.old_value - rt.shipping_delta)
          END,
          rt.shipping_delta,
          rt.would_be_negative
        FROM receipt_targets rt
        ON CONFLICT ("table_name", "record_id", "column_name") DO NOTHING
        RETURNING "record_id", "new_value", "skipped"
      )
      UPDATE "goods_receipts" gr
      SET "payable_amount" = GREATEST(0, b."new_value")
      FROM backed_up b
      WHERE gr."id" = b."record_id"
        AND b."skipped" = false
    `);

    // 2. Gỡ tổng ship (đã làm tròn theo từng PNK) của các PNK COMPLETED khỏi purchase_orders.total_amount
    await queryRunner.query(`
      WITH po_shipping AS (
        SELECT
          gr."po_id" AS po_id,
          SUM(ROUND(COALESCE(gr."shipping_fee", 0))) AS ship_sum
        FROM "goods_receipts" gr
        WHERE gr."status" = 'COMPLETED'
          AND ROUND(COALESCE(gr."shipping_fee", 0)) > 0
          AND gr."po_id" IS NOT NULL
        GROUP BY gr."po_id"
      ),
      po_targets AS (
        SELECT
          po."id" AS po_id,
          COALESCE(po."total_amount", 0) AS old_value,
          ps.ship_sum AS shipping_delta,
          (COALESCE(po."total_amount", 0) - ps.ship_sum < 0) AS would_be_negative
        FROM po_shipping ps
        INNER JOIN "purchase_orders" po ON po."id" = ps.po_id
      ),
      backed_up AS (
        INSERT INTO "po_ship_legacy_backup" (
          "table_name", "record_id", "column_name",
          "old_value", "new_value", "shipping_delta", "skipped"
        )
        SELECT
          'purchase_orders',
          pt.po_id,
          'total_amount',
          pt.old_value,
          CASE
            WHEN pt.would_be_negative THEN pt.old_value
            ELSE GREATEST(0, pt.old_value - pt.shipping_delta)
          END,
          pt.shipping_delta,
          pt.would_be_negative
        FROM po_targets pt
        ON CONFLICT ("table_name", "record_id", "column_name") DO NOTHING
        RETURNING "record_id", "new_value", "skipped"
      )
      UPDATE "purchase_orders" po
      SET "total_amount" = GREATEST(0, b."new_value")
      FROM backed_up b
      WHERE po."id" = b."record_id"
        AND b."skipped" = false
    `);

    // 3. PO gộp cha: trừ đúng tổng delta đã trừ thật (không skipped) của các PO con chưa huỷ,
    // không tính lại từ tổng con để tránh xoá chênh lệch cũ khác trên cha.
    await queryRunner.query(`
      WITH parent_deltas AS (
        SELECT
          po."parent_po_id" AS parent_id,
          SUM(b."shipping_delta") AS parent_delta
        FROM "po_ship_legacy_backup" b
        INNER JOIN "purchase_orders" po ON po."id" = b."record_id"
        WHERE b."table_name" = 'purchase_orders'
          AND b."column_name" = 'total_amount'
          AND b."skipped" = false
          AND b."shipping_delta" > 0
          AND po."parent_po_id" IS NOT NULL
          AND po."status" <> 'CANCELLED'
        GROUP BY po."parent_po_id"
        HAVING SUM(b."shipping_delta") > 0
      ),
      parent_targets AS (
        SELECT
          p."id" AS parent_id,
          COALESCE(p."total_amount", 0) AS old_value,
          pd.parent_delta AS shipping_delta,
          (COALESCE(p."total_amount", 0) - pd.parent_delta < 0) AS would_be_negative
        FROM parent_deltas pd
        INNER JOIN "purchase_orders" p ON p."id" = pd.parent_id
      ),
      backed_up_parents AS (
        INSERT INTO "po_ship_legacy_backup" (
          "table_name", "record_id", "column_name",
          "old_value", "new_value", "shipping_delta", "skipped"
        )
        SELECT
          'purchase_orders',
          pt.parent_id,
          'total_amount',
          pt.old_value,
          CASE
            WHEN pt.would_be_negative THEN pt.old_value
            ELSE GREATEST(0, pt.old_value - pt.shipping_delta)
          END,
          pt.shipping_delta,
          pt.would_be_negative
        FROM parent_targets pt
        ON CONFLICT ("table_name", "record_id", "column_name") DO UPDATE
        SET
          "new_value" = CASE
            WHEN EXCLUDED."skipped" THEN "po_ship_legacy_backup"."new_value"
            ELSE EXCLUDED."new_value"
          END,
          "shipping_delta" = CASE
            WHEN EXCLUDED."skipped" THEN "po_ship_legacy_backup"."shipping_delta"
            ELSE "po_ship_legacy_backup"."old_value" - EXCLUDED."new_value"
          END,
          "skipped" = CASE
            WHEN EXCLUDED."skipped" THEN "po_ship_legacy_backup"."skipped"
            ELSE false
          END
        RETURNING "record_id", "new_value", "skipped"
      )
      UPDATE "purchase_orders" po
      SET "total_amount" = GREATEST(0, bp."new_value")
      FROM backed_up_parents bp
      WHERE po."id" = bp."record_id"
        AND bp."skipped" = false
    `);

    // 4. Gỡ tổng ship của các PNK COMPLETED khỏi suppliers.debt
    // Chỉ tính PNK có payable_amount ban đầu (trước bước 1) > 0, hoặc payable_amount IS NULL (giả định hàng >= 0 nên totalDebt > 0).
    await queryRunner.query(`
      WITH supplier_shipping AS (
        SELECT
          po."supplier_id" AS supplier_id,
          SUM(ROUND(COALESCE(gr."shipping_fee", 0))) AS ship_sum
        FROM "goods_receipts" gr
        INNER JOIN "purchase_orders" po ON po."id" = gr."po_id"
        LEFT JOIN "po_ship_legacy_backup" grb
          ON grb."table_name" = 'goods_receipts'
         AND grb."record_id" = gr."id"
         AND grb."column_name" = 'payable_amount'
        WHERE gr."status" = 'COMPLETED'
          AND ROUND(COALESCE(gr."shipping_fee", 0)) > 0
          AND gr."po_id" IS NOT NULL
          AND po."supplier_id" IS NOT NULL
          AND (
            gr."payable_amount" IS NULL
            OR COALESCE(grb."old_value", gr."payable_amount") > 0
          )
        GROUP BY po."supplier_id"
      ),
      supplier_targets AS (
        SELECT
          s."id" AS supplier_id,
          COALESCE(s."debt", 0) AS old_value,
          ss.ship_sum AS shipping_delta,
          (COALESCE(s."debt", 0) - ss.ship_sum < 0) AS would_be_negative
        FROM supplier_shipping ss
        INNER JOIN "suppliers" s ON s."id" = ss.supplier_id
      ),
      backed_up AS (
        INSERT INTO "po_ship_legacy_backup" (
          "table_name", "record_id", "column_name",
          "old_value", "new_value", "shipping_delta", "skipped"
        )
        SELECT
          'suppliers',
          st.supplier_id,
          'debt',
          st.old_value,
          CASE
            WHEN st.would_be_negative THEN st.old_value
            ELSE GREATEST(0, st.old_value - st.shipping_delta)
          END,
          st.shipping_delta,
          st.would_be_negative
        FROM supplier_targets st
        ON CONFLICT ("table_name", "record_id", "column_name") DO NOTHING
        RETURNING "record_id", "new_value", "skipped"
      )
      UPDATE "suppliers" s
      SET "debt" = GREATEST(0, b."new_value")
      FROM backed_up b
      WHERE s."id" = b."record_id"
        AND b."skipped" = false
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE "goods_receipts" gr
      SET "payable_amount" = COALESCE(gr."payable_amount", 0) + b."shipping_delta"
      FROM "po_ship_legacy_backup" b
      WHERE b."table_name" = 'goods_receipts'
        AND b."column_name" = 'payable_amount'
        AND b."skipped" = false
        AND gr."id" = b."record_id"
    `);

    await queryRunner.query(`
      UPDATE "purchase_orders" po
      SET "total_amount" = COALESCE(po."total_amount", 0) + b."shipping_delta"
      FROM "po_ship_legacy_backup" b
      WHERE b."table_name" = 'purchase_orders'
        AND b."column_name" = 'total_amount'
        AND b."skipped" = false
        AND po."id" = b."record_id"
    `);

    await queryRunner.query(`
      UPDATE "suppliers" s
      SET "debt" = COALESCE(s."debt", 0) + b."shipping_delta"
      FROM "po_ship_legacy_backup" b
      WHERE b."table_name" = 'suppliers'
        AND b."column_name" = 'debt'
        AND b."skipped" = false
        AND s."id" = b."record_id"
    `);

    await queryRunner.query(`DROP TABLE IF EXISTS "po_ship_legacy_backup"`);
  }
}
