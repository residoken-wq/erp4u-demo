import { MigrationInterface, QueryRunner } from 'typeorm';

export class PayslipStandardWorkDaysSource1795928820000 implements MigrationInterface {
    name = 'PayslipStandardWorkDaysSource1795928820000';

    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `ALTER TABLE "payslips" ADD COLUMN IF NOT EXISTS "standard_work_days_source" varchar(16) NULL`,
        );
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "payslips" DROP COLUMN IF EXISTS "standard_work_days_source"`);
    }
}
