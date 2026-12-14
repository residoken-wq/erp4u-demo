import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Đánh dấu phiếu điều chỉnh tồn do chốt kiểm kê sinh ra (chế độ duyệt), để chỉ những phiếu này
 * mới hạch toán chênh lệch kiểm kê khi duyệt. Backfill phiếu đã có theo ref = mã phiếu kiểm kê
 * và lý do hệ thống đặt lúc chốt.
 */
export class AdjustmentRequestStocktakeSource1795488820000 implements MigrationInterface {
  name = 'AdjustmentRequestStocktakeSource1795488820000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "inventory_adjustment_requests" ADD COLUMN "source_stocktake_voucher_id" integer`,
    );
    await queryRunner.query(`
      UPDATE "inventory_adjustment_requests" r
      SET "source_stocktake_voucher_id" = v."id"
      FROM "inventory_vouchers" v
      WHERE r."ref" = v."code"
        AND v."voucher_type" = 'COUNT'
        AND r."reason" = 'Chênh lệch kiểm kê phiếu ' || v."code"
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "inventory_adjustment_requests" DROP COLUMN "source_stocktake_voucher_id"`,
    );
  }
}
