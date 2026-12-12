import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPayslipApproval1795319000000 implements MigrationInterface {
    name = 'AddPayslipApproval1795319000000';

    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query('ALTER TABLE "payslips" ADD COLUMN "is_approved" boolean NOT NULL DEFAULT false');
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query('ALTER TABLE "payslips" DROP COLUMN "is_approved"');
    }
}
