import { MigrationInterface, QueryRunner } from 'typeorm';

export class SupplierReturnCredit1795318450000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "suppliers" ADD COLUMN "credit_balance" numeric(15,2) NOT NULL DEFAULT '0'`);
    await queryRunner.query(
      `ALTER TABLE "suppliers" ADD CONSTRAINT "CHK_suppliers_credit_balance_nonneg" CHECK ("credit_balance" >= 0)`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE suppliers DROP COLUMN credit_balance');
  }
}
