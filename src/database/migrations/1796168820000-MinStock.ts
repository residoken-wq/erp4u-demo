import { MigrationInterface, QueryRunner } from 'typeorm';

export class MinStock1796168820000 implements MigrationInterface {
  name = 'MinStock1796168820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "products" ADD COLUMN "min_stock" numeric(15,2) NULL');
    await queryRunner.query('ALTER TABLE "products" ADD CONSTRAINT "CHK_products_min_stock" CHECK ("min_stock" >= 0)');
    await queryRunner.query('ALTER TABLE "materials" ADD COLUMN "min_stock" numeric(15,2) NULL');
    await queryRunner.query('ALTER TABLE "materials" ADD CONSTRAINT "CHK_materials_min_stock" CHECK ("min_stock" >= 0)');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "materials" DROP CONSTRAINT "CHK_materials_min_stock"');
    await queryRunner.query('ALTER TABLE "materials" DROP COLUMN "min_stock"');
    await queryRunner.query('ALTER TABLE "products" DROP CONSTRAINT "CHK_products_min_stock"');
    await queryRunner.query('ALTER TABLE "products" DROP COLUMN "min_stock"');
  }
}
