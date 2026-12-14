import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Chốt cơ sở VAT (PURCHASE_VAT_BASIS) trên PO và phiếu trả NCC tại thời điểm tạo
 * chứng từ, để đổi cài đặt giữa kỳ không làm tính lại chứng từ cũ.
 * Không backfill: chứng từ cũ (NULL) tiếp tục dùng cài đặt hiện tại.
 */
export class PurchaseVatBasisSnapshot1795318820000 implements MigrationInterface {
  name = 'PurchaseVatBasisSnapshot1795318820000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "purchase_orders" ADD COLUMN IF NOT EXISTS "vat_basis" character varying(10)`,
    );
    await queryRunner.query(
      `ALTER TABLE "purchase_returns" ADD COLUMN IF NOT EXISTS "vat_basis" character varying(10)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "purchase_returns" DROP COLUMN IF EXISTS "vat_basis"`);
    await queryRunner.query(`ALTER TABLE "purchase_orders" DROP COLUMN IF EXISTS "vat_basis"`);
  }
}
