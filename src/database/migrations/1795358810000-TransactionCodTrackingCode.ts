import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Lưu mã vận đơn của phiếu thu nháp đối soát COD (GHTK) vào cột riêng để chống
 * trùng bằng unique index thay vì so khớp nội dung mô tả.
 * Dữ liệu cũ giữ NULL; FinanceService vẫn so khớp mô tả làm dự phòng.
 */
export class TransactionCodTrackingCode1795358810000 implements MigrationInterface {
  name = 'TransactionCodTrackingCode1795358810000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "cod_tracking_code" character varying`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_transactions_cod_tracking_code" ON "transactions" ("cod_tracking_code") WHERE cod_tracking_code IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_transactions_cod_tracking_code"`);
    await queryRunner.query(`ALTER TABLE "transactions" DROP COLUMN IF EXISTS "cod_tracking_code"`);
  }
}
