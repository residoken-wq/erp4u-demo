import { MigrationInterface, QueryRunner } from 'typeorm';

const CATEGORIES: ReadonlyArray<[string, 'INCOME' | 'EXPENSE']> = [
  ['Thu bán hàng', 'INCOME'],
  ['Thu khác', 'INCOME'],
  ['Chi mua hàng', 'EXPENSE'],
  ['Chi lương', 'EXPENSE'],
  ['Chi vận hành', 'EXPENSE'],
  ['Chi khác', 'EXPENSE'],
];

const FORMULAS: ReadonlyArray<[string, string]> = [
  ['WAC_DEFAULT_MATERIAL', 'MATERIAL_PURCHASE'],
  ['WAC_DEFAULT_OUTSOURCING', 'PRODUCT_OUTSOURCING'],
];

// Bản chụp mẫu WAC_EXCL_VAT lúc viết migration, không phụ thuộc mã ứng dụng về sau.
const WAC_AST =
  '{"type":"call","fn":"round","args":[{"type":"binary","op":"/","left":{"type":"binary","op":"+","left":{"type":"binary","op":"+","left":{"type":"binary","op":"*","left":{"type":"var","code":"stock_before"},"right":{"type":"var","code":"current_cost"}},"right":{"type":"binary","op":"*","left":{"type":"var","code":"receipt_qty"},"right":{"type":"binary","op":"/","left":{"type":"var","code":"unit_price"},"right":{"type":"var","code":"conversion_factor"}}}},"right":{"type":"var","code":"shipping_fee_allocated"}},"right":{"type":"binary","op":"+","left":{"type":"var","code":"stock_before"},"right":{"type":"var","code":"receipt_qty"}}}]}';
const WAC_TEXT = 'round((stock_before * current_cost + receipt_qty * unit_price / conversion_factor + shipping_fee_allocated) / (stock_before + receipt_qty))';

/**
 * Khách tạo trước khi có dữ liệu ban đầu: thêm 6 danh mục thu/chi và công thức giá vốn còn thiếu.
 * Chỉ thêm, không sửa dòng đã có. Loại hàng đã có công thức (kể cả đang tắt) thì bỏ qua.
 * Hệ thống mới tinh (chưa có người dùng) bỏ qua, phần khởi tạo khách mới sẽ lo.
 */
export class BackfillTenantDefaults1796098820000 implements MigrationInterface {
  name = 'BackfillTenantDefaults1796098820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    const users = await queryRunner.query('SELECT 1 FROM "users" LIMIT 1');
    if (users.length === 0) return;

    for (const [name, type] of CATEGORIES) {
      await queryRunner.query(
        `INSERT INTO "transaction_categories" ("name", "type")
         SELECT $1::varchar, $2::varchar WHERE NOT EXISTS (
           SELECT 1 FROM "transaction_categories" WHERE lower(btrim("name")) = lower($1::varchar) AND "type" = $2::varchar)`,
        [name, type],
      );
    }

    for (const [code, scope] of FORMULAS) {
      const created = await queryRunner.query(
        `INSERT INTO "cost_formula_definitions" ("code", "name", "target_scope", "is_active")
         SELECT $1::varchar, 'Bình quân gia quyền', $2::varchar, true WHERE NOT EXISTS (
           SELECT 1 FROM "cost_formula_definitions" WHERE "target_scope" = $2::varchar OR "code" = $1::varchar)
         RETURNING "id"`,
        [code, scope],
      );
      if (created.length === 0) continue;
      const version = await queryRunner.query(
        `INSERT INTO "cost_formula_versions"
           ("formula_id", "version_no", "ast_json", "expression_text", "status", "effective_from", "created_by")
         VALUES ($1, 1, $2::jsonb, $3, 'ACTIVE', now(), 'system') RETURNING "id"`,
        [created[0].id, WAC_AST, WAC_TEXT],
      );
      await queryRunner.query('UPDATE "cost_formula_definitions" SET "current_version_id" = $1 WHERE "id" = $2', [
        version[0].id,
        created[0].id,
      ]);
    }
  }

  async down(): Promise<void> {
    // Giữ dữ liệu đã thêm: có thể đã được phiếu thu/chi hoặc phiếu nhập dùng tới.
  }
}
