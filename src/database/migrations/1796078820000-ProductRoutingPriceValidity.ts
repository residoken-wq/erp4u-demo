import { MigrationInterface, QueryRunner } from 'typeorm';

export class ProductRoutingPriceValidity1796078820000 implements MigrationInterface {
  name = 'ProductRoutingPriceValidity1796078820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "product_routings" ADD COLUMN "valid_from" date NULL');
    await queryRunner.query('ALTER TABLE "product_routings" ADD COLUMN "valid_to" date NULL');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "product_routings" DROP COLUMN "valid_to"');
    await queryRunner.query('ALTER TABLE "product_routings" DROP COLUMN "valid_from"');
  }
}
