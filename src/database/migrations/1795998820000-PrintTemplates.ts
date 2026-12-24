import { MigrationInterface, QueryRunner } from 'typeorm';

export class PrintTemplates1795998820000 implements MigrationInterface {
  name = 'PrintTemplates1795998820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE "print_templates" (
      "id" SERIAL NOT NULL,
      "uuid" uuid NOT NULL DEFAULT uuid_generate_v4(),
      "name" character varying NOT NULL,
      "doc_type" character varying NOT NULL,
      "paper" character varying NOT NULL,
      "schema" jsonb NOT NULL,
      "is_default" boolean NOT NULL DEFAULT false,
      "created_by" integer,
      "updated_by" integer,
      "created_at" TIMESTAMP NOT NULL DEFAULT now(),
      "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
      "deleted_at" TIMESTAMP,
      CONSTRAINT "UQ_print_templates_uuid" UNIQUE ("uuid"),
      CONSTRAINT "PK_print_templates" PRIMARY KEY ("id")
    )`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE "print_templates"');
  }
}
