import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPosReturnFields1795338660000 implements MigrationInterface {
  name = 'AddPosReturnFields1795338660000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "sales_returns"
        ADD COLUMN "pos_shift_id" integer,
        ADD COLUMN "request_fingerprint" varchar(64),
        ADD CONSTRAINT "FK_sales_returns_pos_shift"
          FOREIGN KEY ("pos_shift_id") REFERENCES "pos_shifts" ("id") ON DELETE RESTRICT
    `);
    await queryRunner.query(
      'CREATE INDEX "IDX_sales_returns_pos_shift_id" ON "sales_returns" ("pos_shift_id")',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX "IDX_sales_returns_pos_shift_id"');
    await queryRunner.query(`
      ALTER TABLE "sales_returns"
        DROP CONSTRAINT "FK_sales_returns_pos_shift",
        DROP COLUMN "request_fingerprint",
        DROP COLUMN "pos_shift_id"
    `);
  }
}
