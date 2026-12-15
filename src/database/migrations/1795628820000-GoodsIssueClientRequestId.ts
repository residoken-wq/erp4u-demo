import { MigrationInterface, QueryRunner } from 'typeorm';

export class GoodsIssueClientRequestId1795628820000 implements MigrationInterface {
  name = 'GoodsIssueClientRequestId1795628820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "goods_issues"
        ADD COLUMN "client_request_id" character varying(64),
        ADD COLUMN "client_request_fingerprint" character varying(64)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_goods_issues_client_request_id"
      ON "goods_issues" ("client_request_id")
      WHERE "client_request_id" IS NOT NULL
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "UQ_goods_issues_client_request_id"`);
    await queryRunner.query(`
      ALTER TABLE "goods_issues"
        DROP COLUMN "client_request_fingerprint",
        DROP COLUMN "client_request_id"
    `);
  }
}
