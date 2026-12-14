import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Quyền riêng duyệt/từ chối phiếu điều chỉnh tồn (INVENTORY_ADJ_APPROVE).
 * Tenant hiện có: cấp cho nhóm "Quản trị". Chỉ thêm dòng còn thiếu và chỉ bật quyền,
 * không tắt quyền đã cấu hình ở nhóm khác.
 */
export class InventoryAdjApprovePermission1795438820000 implements MigrationInterface {
  name = 'InventoryAdjApprovePermission1795438820000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      INSERT INTO "group_permissions" ("module_code", "can_view", "can_create", "can_update", "can_delete", "view_cost_price", "group_id")
      SELECT 'INVENTORY_ADJ_APPROVE', true, true, true, true, true, ug.id
      FROM "user_groups" ug
      WHERE ug.name = 'Quản trị'
      AND NOT EXISTS (
        SELECT 1 FROM "group_permissions" p
        WHERE p.group_id = ug.id AND p.module_code = 'INVENTORY_ADJ_APPROVE'
      );
    `);

    await queryRunner.query(`
      UPDATE "group_permissions" gp
      SET "can_view" = true, "can_create" = true, "can_update" = true, "can_delete" = true, "view_cost_price" = true
      FROM "user_groups" ug
      WHERE gp.group_id = ug.id
      AND ug.name = 'Quản trị'
      AND gp.module_code = 'INVENTORY_ADJ_APPROVE';
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "group_permissions" WHERE module_code = 'INVENTORY_ADJ_APPROVE'`,
    );
  }
}
