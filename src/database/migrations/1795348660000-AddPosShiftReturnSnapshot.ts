import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPosShiftReturnSnapshot1795348660000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "pos_shifts" ADD COLUMN "return_summary_snapshot" jsonb');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "pos_shifts" DROP COLUMN "return_summary_snapshot"');
  }
}
