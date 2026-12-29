import { MigrationInterface, QueryRunner } from 'typeorm';

export class TaskVersionLock1796088820000 implements MigrationInterface {
  name = 'TaskVersionLock1796088820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "tasks" ADD COLUMN "version" integer NOT NULL DEFAULT \'1\'',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "tasks" DROP COLUMN "version"');
  }
}
