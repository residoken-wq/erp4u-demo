import { MigrationInterface, QueryRunner } from 'typeorm';

export class PayslipWorkSummary1795678820000 implements MigrationInterface {
    name = 'PayslipWorkSummary1795678820000';

    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `ALTER TABLE "payslips" ADD "work_days_source" character varying(50), ADD "overtime_hours" numeric(6,2) NOT NULL DEFAULT '0'`,
        );
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `ALTER TABLE "payslips" DROP COLUMN "overtime_hours", DROP COLUMN "work_days_source"`,
        );
    }
}
