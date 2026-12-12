import { MigrationInterface, QueryRunner } from 'typeorm';

export class CostFormulaStore1795318750000 implements MigrationInterface {
  name = 'CostFormulaStore1795318750000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "cost_formula_definitions" ("id" SERIAL NOT NULL, "code" character varying(80) NOT NULL, "name" character varying(200) NOT NULL, "target_scope" character varying(40) NOT NULL, "category_id" integer, "current_version_id" integer, "is_active" boolean NOT NULL DEFAULT true, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_cost_formula_definitions_code" UNIQUE ("code"), CONSTRAINT "CHK_cost_formula_definitions_scope" CHECK ("target_scope" IN ('MATERIAL_PURCHASE', 'PRODUCT_OUTSOURCING', 'PRODUCT_PRODUCTION')), CONSTRAINT "PK_cost_formula_definitions_id" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_cost_formula_definitions_scope_cat" ON "cost_formula_definitions" ("target_scope", "category_id") `,
    );

    await queryRunner.query(
      `CREATE TABLE "cost_formula_versions" ("id" SERIAL NOT NULL, "formula_id" integer NOT NULL, "version_no" integer NOT NULL, "ast_json" jsonb NOT NULL, "expression_text" text NOT NULL, "rounding_mode" character varying(20) NOT NULL DEFAULT 'ROUND_VND', "zero_div_policy" character varying(24) NOT NULL DEFAULT 'FALLBACK_CURRENT', "effective_from" TIMESTAMP WITH TIME ZONE, "status" character varying(16) NOT NULL DEFAULT 'DRAFT', "created_by" character varying(120), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_cost_formula_versions_formula_ver" UNIQUE ("formula_id", "version_no"), CONSTRAINT "CHK_cost_formula_versions_status" CHECK ("status" IN ('DRAFT', 'ACTIVE', 'ARCHIVED')), CONSTRAINT "CHK_cost_formula_versions_zero_div" CHECK ("zero_div_policy" IN ('FALLBACK_CURRENT', 'ERROR')), CONSTRAINT "CHK_cost_formula_versions_rounding" CHECK ("rounding_mode" IN ('ROUND_VND', 'NONE')), CONSTRAINT "PK_cost_formula_versions_id" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_cost_formula_versions_formula_status_eff" ON "cost_formula_versions" ("formula_id", "status", "effective_from") `,
    );

    await queryRunner.query(
      `ALTER TABLE "cost_formula_definitions" ADD CONSTRAINT "FK_cost_formula_definitions_category" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "cost_formula_definitions" ADD CONSTRAINT "FK_cost_formula_definitions_current_version" FOREIGN KEY ("current_version_id") REFERENCES "cost_formula_versions"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "cost_formula_versions" ADD CONSTRAINT "FK_cost_formula_versions_formula" FOREIGN KEY ("formula_id") REFERENCES "cost_formula_definitions"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );

    await queryRunner.query(
      `ALTER TABLE "stock_history" ` +
        `ADD COLUMN IF NOT EXISTS "unit_cost" numeric(18,4), ` +
        `ADD COLUMN IF NOT EXISTS "cost_before" numeric(18,4), ` +
        `ADD COLUMN IF NOT EXISTS "cost_after" numeric(18,4), ` +
        `ADD COLUMN IF NOT EXISTS "formula_version_id" integer, ` +
        `ADD COLUMN IF NOT EXISTS "cost_inputs_snapshot" jsonb`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_stock_history_formula_version_id" ON "stock_history" ("formula_version_id")`,
    );
    await queryRunner.query(
      `ALTER TABLE "stock_history" ADD CONSTRAINT "FK_stock_history_formula_version" FOREIGN KEY ("formula_version_id") REFERENCES "cost_formula_versions"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "stock_history" DROP CONSTRAINT IF EXISTS "FK_stock_history_formula_version"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_stock_history_formula_version_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "stock_history" ` +
        `DROP COLUMN IF EXISTS "cost_inputs_snapshot", ` +
        `DROP COLUMN IF EXISTS "formula_version_id", ` +
        `DROP COLUMN IF EXISTS "cost_after", ` +
        `DROP COLUMN IF EXISTS "cost_before", ` +
        `DROP COLUMN IF EXISTS "unit_cost"`,
    );

    await queryRunner.query(
      `ALTER TABLE "cost_formula_versions" DROP CONSTRAINT IF EXISTS "FK_cost_formula_versions_formula"`,
    );
    await queryRunner.query(
      `ALTER TABLE "cost_formula_definitions" DROP CONSTRAINT IF EXISTS "FK_cost_formula_definitions_current_version"`,
    );
    await queryRunner.query(
      `ALTER TABLE "cost_formula_definitions" DROP CONSTRAINT IF EXISTS "FK_cost_formula_definitions_category"`,
    );

    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_cost_formula_versions_formula_status_eff"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "cost_formula_versions"`);

    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_cost_formula_definitions_scope_cat"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "cost_formula_definitions"`);
  }
}
