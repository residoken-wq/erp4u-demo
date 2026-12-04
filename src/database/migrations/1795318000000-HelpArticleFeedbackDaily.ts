import { MigrationInterface, QueryRunner } from 'typeorm';

export class HelpArticleFeedbackDaily1795318000000 implements MigrationInterface {
  name = 'HelpArticleFeedbackDaily1795318000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "help_article_feedback_daily" (` +
        `"article_id" character varying(64) NOT NULL, ` +
        `"day" date NOT NULL, ` +
        `"kind" character varying(8) NOT NULL, ` +
        `"count" integer NOT NULL DEFAULT 0, ` +
        `CONSTRAINT "CHK_0930a44e69095c6ecd51fca8b7" CHECK ("kind" IN ('up', 'down')), ` +
        `CONSTRAINT "PK_ae9662dfc34a7bc096c0629483f" PRIMARY KEY ("article_id", "day", "kind")` +
      `)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "help_article_feedback_daily"`);
  }
}
