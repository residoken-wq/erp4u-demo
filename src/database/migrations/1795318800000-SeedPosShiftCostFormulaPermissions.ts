import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Gán quyền module POS_SHIFT và COST_FORMULA cho các nhóm theo quyết định
 * chủ dự án ngày 12/12/2026.
 *
 * - POS_SHIFT (xem, mở ca/nộp/rút tiền = can_create, đóng ca = can_update):
 *   nhóm "Thu ngân", "Quản lý bán hàng"; bổ sung nhóm "Kinh doanh" theo quyết định
 *   ngày 13/12/2026 (mẫu nhóm mặc định không có hai nhóm trên).
 * - COST_FORMULA (xem/sửa = can_view + can_update): nhóm "Quản trị", "Kế toán".
 *
 * Nhóm được tìm theo tên chính xác; nhóm nào không tồn tại trong tenant thì
 * câu lệnh không tác động gì. Bảng group_permissions không có ràng buộc unique
 * (group_id, module_code) nên dùng NOT EXISTS thay cho ON CONFLICT.
 * Dòng quyền đã có thì chỉ bật thêm cờ cần thiết, không tắt cờ nào.
 */
const GRANTS: Array<{
  module: string;
  groups: string[];
  flags: Array<'can_view' | 'can_create' | 'can_update'>;
}> = [
  {
    module: 'POS_SHIFT',
    groups: ['Thu ngân', 'Quản lý bán hàng', 'Kinh doanh'],
    flags: ['can_view', 'can_create', 'can_update'],
  },
  {
    // Trả hàng tại quầy cho đơn mình phụ trách (không gồm POS_RETURN_OTHER)
    module: 'POS_RETURN',
    groups: ['Thu ngân', 'Quản lý bán hàng', 'Kinh doanh'],
    flags: ['can_view', 'can_create'],
  },
  {
    module: 'COST_FORMULA',
    groups: ['Quản trị', 'Kế toán'],
    flags: ['can_view', 'can_update'],
  },
];

const DOWN_SKIP_GROUPS = ['Quản trị'];

export class SeedPosShiftCostFormulaPermissions1795318800000 implements MigrationInterface {
  name = 'SeedPosShiftCostFormulaPermissions1795318800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const grant of GRANTS) {
      const has = (flag: string) => (grant.flags.includes(flag as any) ? 'true' : 'false');

      // 1. Nhóm chưa có dòng quyền cho module -> thêm dòng mới
      await queryRunner.query(
        `INSERT INTO "group_permissions" ("module_code", "can_view", "can_create", "can_update", "can_delete", "view_cost_price", "group_id")
         SELECT $1::varchar, ${has('can_view')}, ${has('can_create')}, ${has('can_update')}, false, false, ug.id
         FROM "user_groups" ug
         WHERE ug.name = ANY($2::varchar[])
           AND NOT EXISTS (
             SELECT 1 FROM "group_permissions" p
             WHERE p.group_id = ug.id AND p.module_code = $1::varchar
           )`,
        [grant.module, grant.groups],
      );

      // 2. Nhóm đã có dòng quyền -> chỉ bật thêm cờ cần thiết
      const sets = grant.flags.map((f) => `"${f}" = true`).join(', ');
      await queryRunner.query(
        `UPDATE "group_permissions" p SET ${sets}
         FROM "user_groups" ug
         WHERE p.group_id = ug.id AND p.module_code = $1::varchar AND ug.name = ANY($2::varchar[])`,
        [grant.module, grant.groups],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Tắt lại các cờ đã cấp cho đúng các nhóm/module trên. Không xoá dòng quyền
    // để không mất cấu hình khác (vd can_delete, view_cost_price) của nhóm.
    // Bỏ qua nhóm "Quản trị": mẫu nhóm mặc định vốn đã cấp toàn quyền mọi module.
    for (const grant of GRANTS) {
      const groups = grant.groups.filter((g) => !DOWN_SKIP_GROUPS.includes(g));
      if (groups.length === 0) continue;
      const sets = grant.flags.map((f) => `"${f}" = false`).join(', ');
      await queryRunner.query(
        `UPDATE "group_permissions" p SET ${sets}
         FROM "user_groups" ug
         WHERE p.group_id = ug.id AND p.module_code = $1::varchar AND ug.name = ANY($2::varchar[])`,
        [grant.module, groups],
      );
    }
  }
}
