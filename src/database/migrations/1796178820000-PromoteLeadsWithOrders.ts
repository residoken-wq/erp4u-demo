import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Chủ dự án chốt 02/01/2027: khách tiềm năng cũ đã có đơn chốt thì chuyển thành khách hàng,
 * cùng quy tắc với promoteLeadToCustomer (lead_status giữ nguyên, null -> NEW).
 * Chỉ có báo giá, đơn chờ xác nhận hoặc đơn đã huỷ thì giữ là khách tiềm năng.
 * Mỗi khách được chuyển có một dòng trong activity_logs kèm giá trị cũ. updated_at không đổi.
 */
export class PromoteLeadsWithOrders1796178820000 implements MigrationInterface {
  name = 'PromoteLeadsWithOrders1796178820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      WITH target AS (
        SELECT c."id", c."lead_status" FROM "customers" c
        WHERE c."type" = 'LEAD' AND EXISTS (
          SELECT 1 FROM "sales_orders" o
          WHERE o."customer_id" = c."id" AND o."status" <> 'CANCELLED'
            AND (o."confirmed_at" IS NOT NULL OR o."status" IN (
              'SO_CONFIRMED', 'DEPOSITED', 'IN_PRODUCTION', 'PLANNED', 'PARTIAL_DELIVERY', 'DELIVERED', 'COMPLETED'))
        )
        FOR UPDATE OF c
      ), promoted AS (
        UPDATE "customers" c SET "type" = 'CUSTOMER', "lead_status" = COALESCE(c."lead_status", 'NEW')
        FROM target WHERE c."id" = target."id"
        RETURNING c."id", target."lead_status" AS old_status, c."lead_status" AS new_status
      )
      INSERT INTO "activity_logs" ("module", "action", "description", "username", "full_name", "entity_id", "details")
      SELECT 'CUSTOMERS', 'PROMOTE_LEAD', 'Chuyển khách tiềm năng đã có đơn thành khách hàng', 'System', 'System', "id"::text,
        jsonb_build_object(
          'old', jsonb_build_object('type', 'LEAD', 'lead_status', old_status),
          'new', jsonb_build_object('type', 'CUSTOMER', 'lead_status', new_status))
      FROM promoted
    `);
  }

  async down(): Promise<void> {
    // Không tự đổi ngược: sau khi chuyển, khách có thể đã phát sinh đơn mới. Giá trị cũ nằm trong activity_logs.
  }
}
