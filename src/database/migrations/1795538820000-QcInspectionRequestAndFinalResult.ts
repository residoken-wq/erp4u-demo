import { MigrationInterface, QueryRunner } from 'typeorm';

export class QcInspectionRequestAndFinalResult1795538820000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "quality_inspections"
        ADD COLUMN "client_request_id" varchar(64),
        ADD COLUMN "client_request_fingerprint" varchar(64),
        ADD COLUMN "final_result" varchar(30),
        ADD CONSTRAINT "CHK_quality_inspections_final_result"
          CHECK ("final_result" IN ('ACCEPT', 'CONDITIONAL_ACCEPT', 'REJECT', 'SORTING'))
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_quality_inspections_client_request_id"
        ON "quality_inspections" ("client_request_id") WHERE "client_request_id" IS NOT NULL
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX "UQ_quality_inspections_client_request_id"');
    await queryRunner.query(`
      ALTER TABLE "quality_inspections"
        DROP CONSTRAINT "CHK_quality_inspections_final_result",
        DROP COLUMN "final_result",
        DROP COLUMN "client_request_fingerprint",
        DROP COLUMN "client_request_id"
    `);
  }
}
