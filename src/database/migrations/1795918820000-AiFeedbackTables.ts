import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Tạo bảng ai_feedbacks và ai_learned_examples (entity AiFeedback / AiLearnedExample).
 * Idempotent: một số DB có thể đã có bảng do synchronize.
 */
export class AiFeedbackTables1795918820000 implements MigrationInterface {
  name = 'AiFeedbackTables1795918820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "ai_feedbacks" ("id" SERIAL NOT NULL, "user_id" character varying(255) NOT NULL, "message_id" character varying(255), "rating" character varying(50) NOT NULL, "user_correction" text, "original_question" text NOT NULL, "original_answer" text NOT NULL, "tool_used" character varying(100), "resolved" boolean NOT NULL DEFAULT false, "created_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_ai_feedbacks_id" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "ai_learned_examples" ("id" SERIAL NOT NULL, "question_pattern" text NOT NULL, "expected_tool" character varying(100) NOT NULL, "expected_args" json NOT NULL, "example_answer" text, "source" character varying(50) NOT NULL DEFAULT 'FEEDBACK', "usage_count" integer NOT NULL DEFAULT '0', "effectiveness_score" numeric(3,2) NOT NULL DEFAULT '1', "created_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "PK_ai_learned_examples_id" PRIMARY KEY ("id"))`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "ai_learned_examples"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "ai_feedbacks"`);
  }
}
