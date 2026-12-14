import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * DEL-SOFT: cột is_active cho khách hàng, nhà cung cấp, nguyên phụ liệu để "Ngừng sử dụng" thay vì xoá.
 * Sản phẩm và kho đã có is_active.
 */
export class CatalogIsActive1795328850000 implements MigrationInterface {
  name = 'CatalogIsActive1795328850000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "customers" ADD "is_active" boolean NOT NULL DEFAULT true`);
    await queryRunner.query(`ALTER TABLE "suppliers" ADD "is_active" boolean NOT NULL DEFAULT true`);
    await queryRunner.query(`ALTER TABLE "materials" ADD "is_active" boolean NOT NULL DEFAULT true`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "materials" DROP COLUMN "is_active"`);
    await queryRunner.query(`ALTER TABLE "suppliers" DROP COLUMN "is_active"`);
    await queryRunner.query(`ALTER TABLE "customers" DROP COLUMN "is_active"`);
  }
}
