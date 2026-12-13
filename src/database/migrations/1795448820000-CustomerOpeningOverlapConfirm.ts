import { MigrationInterface, QueryRunner } from 'typeorm';

/** Lưu người và thời điểm xác nhận số dư đầu kỳ không trùng với đơn bán chưa thu đã có trong hệ thống. */
export class CustomerOpeningOverlapConfirm1795448820000 implements MigrationInterface {
  name = 'CustomerOpeningOverlapConfirm1795448820000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "customer_opening_balances" ADD COLUMN IF NOT EXISTS "overlap_confirmed_by" character varying(150)`,
    );
    await queryRunner.query(
      `ALTER TABLE "customer_opening_balances" ADD COLUMN IF NOT EXISTS "overlap_confirmed_at" TIMESTAMP`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "customer_opening_balances" DROP COLUMN IF EXISTS "overlap_confirmed_at"`);
    await queryRunner.query(`ALTER TABLE "customer_opening_balances" DROP COLUMN IF EXISTS "overlap_confirmed_by"`);
  }
}
