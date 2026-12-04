import { MigrationInterface, QueryRunner } from 'typeorm';

export class FinanceReviewSnapshots1795318550000 implements MigrationInterface {
    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query('ALTER TABLE "accounting_periods" ADD COLUMN "ledger_snapshot" jsonb');
        await queryRunner.query('ALTER TABLE "transactions" ADD COLUMN "business_date" date');
        await queryRunner.query('ALTER TABLE "customer_credits" ADD COLUMN "idempotency_fingerprint" varchar(64)');
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query('ALTER TABLE "customer_credits" DROP COLUMN "idempotency_fingerprint"');
        await queryRunner.query('ALTER TABLE "transactions" DROP COLUMN "business_date"');
        await queryRunner.query('ALTER TABLE "accounting_periods" DROP COLUMN "ledger_snapshot"');
    }
}
