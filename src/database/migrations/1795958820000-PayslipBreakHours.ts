import { MigrationInterface, QueryRunner } from 'typeorm';

export class PayslipBreakHours1795958820000 implements MigrationInterface {
    name = 'PayslipBreakHours1795958820000';

    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `ALTER TABLE "payslips" ADD "break_hours" numeric(6,2) NOT NULL DEFAULT '0'`,
        );
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "payslips" DROP COLUMN "break_hours"`);
    }
}
