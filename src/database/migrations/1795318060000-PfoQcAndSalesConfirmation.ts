import { MigrationInterface, QueryRunner } from 'typeorm';

export class PfoQcAndSalesConfirmation1795318060000 implements MigrationInterface {
    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            ALTER TABLE "pfo_qc_records"
                ADD COLUMN "milestone_id" integer,
                ADD COLUMN "milestone_name" text,
                ADD COLUMN "attachment_url" text
        `);
        await queryRunner.query(`
            ALTER TABLE "sales_orders"
                ADD COLUMN "confirmed_at" timestamptz,
                ADD COLUMN "confirmed_by_id" integer,
                ADD COLUMN "confirmed_by_name" text
        `);
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            ALTER TABLE "sales_orders"
                DROP COLUMN "confirmed_by_name",
                DROP COLUMN "confirmed_by_id",
                DROP COLUMN "confirmed_at"
        `);
        await queryRunner.query(`
            ALTER TABLE "pfo_qc_records"
                DROP COLUMN "attachment_url",
                DROP COLUMN "milestone_name",
                DROP COLUMN "milestone_id"
        `);
    }
}
