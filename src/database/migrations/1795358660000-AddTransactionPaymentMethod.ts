import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Lưu phương thức thanh toán của phiếu thu (CASH/BANK…) thành cột riêng để luồng
 * hoàn nhanh tại quầy xác định khoản thu tiền mặt bằng dữ liệu có cấu trúc.
 * Dữ liệu cũ giữ NULL và đi luồng trả hàng hiện hành.
 */
export class AddTransactionPaymentMethod1795358660000 implements MigrationInterface {
  name = 'AddTransactionPaymentMethod1795358660000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "payment_method" character varying`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "transactions" DROP COLUMN IF EXISTS "payment_method"`);
  }
}
