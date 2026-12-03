import { MigrationInterface, QueryRunner } from 'typeorm';

export class UserPasswordReset1795318050000 implements MigrationInterface {
  name = 'UserPasswordReset1795318050000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "users"
        ADD COLUMN "password_reset_hash" varchar(64),
        ADD COLUMN "password_reset_expires_at" timestamptz,
        ADD COLUMN "session_version" integer NOT NULL DEFAULT 0
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "IDX_users_password_reset_hash"
      ON "users" ("password_reset_hash") WHERE password_reset_hash IS NOT NULL
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX "IDX_users_password_reset_hash"');
    await queryRunner.query(`
      ALTER TABLE "users"
        DROP COLUMN "password_reset_hash",
        DROP COLUMN "password_reset_expires_at",
        DROP COLUMN "session_version"
    `);
  }
}
