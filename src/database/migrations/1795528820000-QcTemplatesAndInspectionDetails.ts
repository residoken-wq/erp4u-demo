import { MigrationInterface, QueryRunner } from 'typeorm';

export class QcTemplatesAndInspectionDetails1795528820000 implements MigrationInterface {
  name = 'QcTemplatesAndInspectionDetails1795528820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "qc_templates" (
        "id" serial NOT NULL,
        CONSTRAINT "PK_qc_templates" PRIMARY KEY ("id"),
        "code" varchar NOT NULL UNIQUE,
        "name" varchar NOT NULL,
        "scope" varchar NOT NULL,
        "sampling_method" varchar NOT NULL,
        "inspection_level" varchar NOT NULL DEFAULT 'II',
        "aql_critical" numeric(6,3) NOT NULL DEFAULT 0,
        "aql_major" numeric(6,3) NOT NULL DEFAULT 2.5,
        "aql_minor" numeric(6,3) NOT NULL DEFAULT 4.0,
        "fixed_percent" numeric(5,2),
        "is_default" boolean NOT NULL DEFAULT false,
        "is_active" boolean NOT NULL DEFAULT true,
        "created_at" timestamp NOT NULL DEFAULT now(),
        "updated_at" timestamp NOT NULL DEFAULT now(),
        CONSTRAINT "CHK_qc_templates_scope" CHECK ("scope" IN ('MATERIAL', 'PRODUCT', 'OUTSOURCING')),
        CONSTRAINT "CHK_qc_templates_sampling_method" CHECK ("sampling_method" IN ('AQL', 'FULL_100', 'FIXED_PERCENT')),
        CONSTRAINT "CHK_qc_templates_inspection_level" CHECK ("inspection_level" IN ('I', 'II', 'III', 'S-1', 'S-2', 'S-3', 'S-4'))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_qc_templates_default_scope" ON "qc_templates" ("scope") WHERE "is_default"
    `);
    await queryRunner.query(`
      CREATE TABLE "qc_template_criteria" (
        "id" serial NOT NULL,
        CONSTRAINT "PK_qc_template_criteria" PRIMARY KEY ("id"),
        "template_id" integer NOT NULL,
        "name" varchar NOT NULL,
        "check_type" varchar NOT NULL,
        "spec" text,
        "tolerance" varchar,
        "default_severity" varchar NOT NULL,
        "is_required" boolean NOT NULL DEFAULT true,
        "sort_order" integer NOT NULL DEFAULT 0,
        CONSTRAINT "FK_qc_template_criteria_template"
          FOREIGN KEY ("template_id") REFERENCES "qc_templates" ("id") ON DELETE CASCADE,
        CONSTRAINT "CHK_qc_template_criteria_check_type" CHECK ("check_type" IN ('VISUAL', 'MEASURE', 'PASS_FAIL')),
        CONSTRAINT "CHK_qc_template_criteria_severity" CHECK ("default_severity" IN ('CRITICAL', 'MAJOR', 'MINOR'))
      )
    `);
    await queryRunner.query(`
      CREATE TABLE "qc_template_assignments" (
        "id" serial NOT NULL,
        CONSTRAINT "PK_qc_template_assignments" PRIMARY KEY ("id"),
        "target_type" varchar NOT NULL,
        "target_id" integer NOT NULL DEFAULT 0,
        "target_key" varchar NOT NULL DEFAULT '',
        "supplier_id" integer NOT NULL DEFAULT 0,
        "template_id" integer NOT NULL,
        "inspection_level_override" varchar,
        "note" text,
        "created_at" timestamp NOT NULL DEFAULT now(),
        CONSTRAINT "FK_qc_template_assignments_template"
          FOREIGN KEY ("template_id") REFERENCES "qc_templates" ("id"),
        CONSTRAINT "CHK_qc_template_assignments_target_type"
          CHECK ("target_type" IN ('MATERIAL', 'PRODUCT', 'MATERIAL_CATEGORY', 'PRODUCT_CATEGORY', 'SUPPLIER')),
        CONSTRAINT "CHK_qc_template_assignments_level"
          CHECK ("inspection_level_override" IN ('I', 'II', 'III', 'S-1', 'S-2', 'S-3', 'S-4'))
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_qc_template_assignments_target"
        ON "qc_template_assignments" ("target_type", "target_id", "target_key", "supplier_id")
    `);
    await queryRunner.query(`
      ALTER TABLE "quality_inspections"
        ADD COLUMN "goods_receipt_id" integer,
        ADD COLUMN "template_id" integer,
        ADD COLUMN "sampling_method" varchar,
        ADD COLUMN "inspection_level" varchar,
        ADD COLUMN "switch_state" varchar,
        ADD COLUMN "aql_critical" numeric(6,3),
        ADD COLUMN "aql_major" numeric(6,3),
        ADD COLUMN "aql_minor" numeric(6,3),
        ADD COLUMN "code_letter" varchar,
        ADD COLUMN "sample_size" integer,
        ADD COLUMN "sampling_plan" jsonb,
        ADD COLUMN "suggested_result" varchar,
        ADD COLUMN "suggested_reason" text,
        ADD COLUMN "confirmed_by" integer,
        ADD COLUMN "confirmed_at" timestamp,
        ADD COLUMN "override_reason" text
    `);
    await queryRunner.query(`
      CREATE TABLE "quality_inspection_lines" (
        "id" serial NOT NULL,
        CONSTRAINT "PK_quality_inspection_lines" PRIMARY KEY ("id"),
        "inspection_id" integer NOT NULL,
        "po_item_id" integer,
        "material_id" integer,
        "product_id" integer,
        "uom" varchar,
        "lot_qty" numeric(14,3) NOT NULL,
        "sample_size" integer,
        "defects_critical" integer NOT NULL DEFAULT 0,
        "defects_major" integer NOT NULL DEFAULT 0,
        "defects_minor" integer NOT NULL DEFAULT 0,
        "accepted_qty" numeric(14,3),
        "rejected_qty" numeric(14,3),
        "line_result" varchar,
        CONSTRAINT "FK_quality_inspection_lines_inspection"
          FOREIGN KEY ("inspection_id") REFERENCES "quality_inspections" ("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_quality_inspection_lines_inspection" ON "quality_inspection_lines" ("inspection_id")
    `);
    await queryRunner.query(`
      CREATE TABLE "quality_inspection_checks" (
        "id" serial NOT NULL,
        CONSTRAINT "PK_quality_inspection_checks" PRIMARY KEY ("id"),
        "line_id" integer NOT NULL,
        "criterion_id" integer NOT NULL,
        "result" varchar NOT NULL,
        "measured_value" varchar,
        "note" text,
        CONSTRAINT "FK_quality_inspection_checks_line"
          FOREIGN KEY ("line_id") REFERENCES "quality_inspection_lines" ("id") ON DELETE CASCADE,
        CONSTRAINT "FK_quality_inspection_checks_criterion"
          FOREIGN KEY ("criterion_id") REFERENCES "qc_template_criteria" ("id"),
        CONSTRAINT "CHK_quality_inspection_checks_result" CHECK ("result" IN ('PASS', 'FAIL', 'NA'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_quality_inspection_checks_line" ON "quality_inspection_checks" ("line_id")
    `);
    await queryRunner.query(`
      WITH defaults AS (
        INSERT INTO "qc_templates" (
          "code", "name", "scope", "sampling_method", "inspection_level",
          "aql_critical", "aql_major", "aql_minor", "is_default", "is_active"
        )
        VALUES
          ('QC-MAC-DINH-MATERIAL', 'QC mặc định vật tư', 'MATERIAL', 'AQL', 'II', 0, 2.5, 4.0, true, true),
          ('QC-MAC-DINH-PRODUCT', 'QC mặc định thành phẩm', 'PRODUCT', 'AQL', 'II', 0, 2.5, 4.0, true, true),
          ('QC-MAC-DINH-OUTSOURCING', 'QC mặc định gia công', 'OUTSOURCING', 'AQL', 'II', 0, 2.5, 4.0, true, true)
        RETURNING "id"
      )
      INSERT INTO "qc_template_criteria" ("template_id", "name", "check_type", "default_severity", "is_required", "sort_order")
      SELECT defaults."id", criteria.name, criteria.check_type, criteria.severity, true, criteria.sort_order
      FROM defaults
      CROSS JOIN (VALUES
        ('Ngoại quan', 'VISUAL', 'MINOR', 1),
        ('Số lượng/quy cách', 'PASS_FAIL', 'MAJOR', 2)
      ) AS criteria(name, check_type, severity, sort_order)
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "quality_inspection_checks"');
    await queryRunner.query('DROP TABLE "quality_inspection_lines"');
    await queryRunner.query(`
      ALTER TABLE "quality_inspections"
        DROP COLUMN "override_reason",
        DROP COLUMN "confirmed_at",
        DROP COLUMN "confirmed_by",
        DROP COLUMN "suggested_reason",
        DROP COLUMN "suggested_result",
        DROP COLUMN "sampling_plan",
        DROP COLUMN "sample_size",
        DROP COLUMN "code_letter",
        DROP COLUMN "aql_minor",
        DROP COLUMN "aql_major",
        DROP COLUMN "aql_critical",
        DROP COLUMN "switch_state",
        DROP COLUMN "inspection_level",
        DROP COLUMN "sampling_method",
        DROP COLUMN "template_id",
        DROP COLUMN "goods_receipt_id"
    `);
    await queryRunner.query('DROP TABLE "qc_template_assignments"');
    await queryRunner.query('DROP TABLE "qc_template_criteria"');
    await queryRunner.query('DROP TABLE "qc_templates"');
  }
}
