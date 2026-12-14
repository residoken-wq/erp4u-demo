import { MigrationInterface, QueryRunner } from 'typeorm';

export class UniquePayslipPeriod1795498820000 implements MigrationInterface {
  name = 'UniquePayslipPeriod1795498820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('LOCK TABLE "payslips" IN SHARE MODE');
    const [duplicate] = await queryRunner.query(`
      SELECT "employee_id", "year", "month", COUNT(*) AS "count"
      FROM "payslips"
      GROUP BY "employee_id", "year", "month"
      HAVING COUNT(*) > 1
      ORDER BY "employee_id", "year", "month"
      LIMIT 1
    `);
    if (duplicate) {
      throw new Error(
        `Không thể tạo chỉ mục duy nhất cho phiếu lương. Nhân viên ID ${duplicate.employee_id} có ${duplicate.count} phiếu trong kỳ ${duplicate.month}/${duplicate.year}. Cần xử lý phiếu trùng trước khi chạy lại migration.`,
      );
    }
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_payslips_employee_year_month"
      ON "payslips" ("employee_id", "year", "month")
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX "UQ_payslips_employee_year_month"');
  }
}
