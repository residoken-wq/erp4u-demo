import { MigrationInterface, QueryRunner } from 'typeorm';

export class DashboardLayouts1796008820000 implements MigrationInterface {
  name = 'DashboardLayouts1796008820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "dashboard_layouts" ("id" SERIAL NOT NULL, "role_id" integer NOT NULL, "layout" jsonb NOT NULL, "updated_by" integer, "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_dashboard_layouts_role_id" UNIQUE ("role_id"), CONSTRAINT "PK_dashboard_layouts_id" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "dashboard_layouts" ADD CONSTRAINT "FK_dashboard_layouts_role_id" FOREIGN KEY ("role_id") REFERENCES "user_groups"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "dashboard_layouts" DROP CONSTRAINT IF EXISTS "FK_dashboard_layouts_role_id"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "dashboard_layouts"`);
  }
}
