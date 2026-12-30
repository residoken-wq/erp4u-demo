import { MigrationInterface, QueryRunner } from 'typeorm';

export class ProductRoutingsUnique1796138820000 implements MigrationInterface {
  name = 'ProductRoutingsUnique1796138820000';

  async up(queryRunner: QueryRunner): Promise<void> {
    // Chủ dự án chốt 29/12/2026: giữ dòng mới nhất (id lớn nhất) của mỗi cặp sản phẩm + công đoạn.
    // Không có khoá ngoại trỏ vào product_routings. So sánh bằng (=) nên bỏ qua dòng có ID NULL.
    await queryRunner.query(`
      DELETE FROM "product_routings" AS duplicate
      USING "product_routings" AS newer
      WHERE duplicate."product_id" = newer."product_id"
        AND duplicate."process_id" = newer."process_id"
        AND duplicate."id" < newer."id"
    `);
    await queryRunner.query(
      'CREATE UNIQUE INDEX "UQ_product_routings_product_process" ON "product_routings" ("product_id", "process_id")',
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // Dropping the index cannot restore merged rows.
    await queryRunner.query('DROP INDEX "UQ_product_routings_product_process"');
  }
}
