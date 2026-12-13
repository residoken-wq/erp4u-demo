import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Cấp HR_SENSITIVE:view cho nhóm đang quản lý nhân sự khi module này được tách khỏi HR.
 * Đối tượng nhận quyền:
 *  - nhóm có HR can_view = true VÀ can_update = true;
 *  - nhóm "Quản trị" (mẫu nhóm quản trị mặc định).
 * Các nhóm khác không đổi. Chạy lại không tạo dòng trùng.
 */
export class GrantHrSensitiveView1795418820000 implements MigrationInterface {
  name = 'GrantHrSensitiveView1795418820000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const targetGroups = `
      SELECT ug.id FROM "user_groups" ug
      WHERE ug.name = 'Quản trị'
         OR EXISTS (
           SELECT 1 FROM "group_permissions" hr
           WHERE hr.group_id = ug.id AND hr.module_code = 'HR'
             AND hr.can_view = true AND hr.can_update = true
         )
    `;

    // 1. Dòng HR_SENSITIVE đã có nhưng chưa bật quyền nào (dòng tạo sẵn khi lưu ma trận quyền)
    await queryRunner.query(`
      UPDATE "group_permissions" gp
      SET "can_view" = true
      WHERE gp.module_code = 'HR_SENSITIVE'
        AND gp.can_view = false AND gp.can_create = false
        AND gp.can_update = false AND gp.can_delete = false
        AND gp.group_id IN (${targetGroups})
    `);

    // 2. Nhóm chưa có dòng HR_SENSITIVE
    await queryRunner.query(`
      INSERT INTO "group_permissions" ("module_code", "can_view", "can_create", "can_update", "can_delete", "view_cost_price", "group_id")
      SELECT 'HR_SENSITIVE', true, false, false, false, false, t.id
      FROM (${targetGroups}) t
      WHERE NOT EXISTS (
        SELECT 1 FROM "group_permissions" p
        WHERE p.group_id = t.id AND p.module_code = 'HR_SENSITIVE'
      )
    `);
  }

  public async down(): Promise<void> {
    // Dữ liệu phân quyền có thể đã được chỉnh sau khi cấp; không tự thu hồi.
  }
}
