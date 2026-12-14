import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Chuẩn hoá mặc định numeric của qc_templates để khớp entity và kiểm drift của TypeORM:
 * aql_critical mặc định '0'; aql_major/aql_minor không có mặc định (service luôn truyền giá trị).
 */
export class QcTemplateNumericDefaults1795548820000 implements MigrationInterface {
  name = 'QcTemplateNumericDefaults1795548820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "qc_templates" ALTER COLUMN "aql_critical" SET DEFAULT '0'`);
    await queryRunner.query(`ALTER TABLE "qc_templates" ALTER COLUMN "aql_major" DROP DEFAULT`);
    await queryRunner.query(`ALTER TABLE "qc_templates" ALTER COLUMN "aql_minor" DROP DEFAULT`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "qc_templates" ALTER COLUMN "aql_minor" SET DEFAULT 4.0`);
    await queryRunner.query(`ALTER TABLE "qc_templates" ALTER COLUMN "aql_major" SET DEFAULT 2.5`);
    await queryRunner.query(`ALTER TABLE "qc_templates" ALTER COLUMN "aql_critical" SET DEFAULT 0`);
  }
}
