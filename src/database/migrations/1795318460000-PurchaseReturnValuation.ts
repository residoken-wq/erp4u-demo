import { MigrationInterface, QueryRunner } from 'typeorm';

export class PurchaseReturnValuation1795318460000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE goods_receipt_items ADD COLUMN return_snapshot jsonb');
    await queryRunner.query('ALTER TABLE purchase_return_items ADD COLUMN source_vat_rate numeric(8,4), ADD COLUMN valuation_document text');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE purchase_return_items DROP COLUMN valuation_document, DROP COLUMN source_vat_rate');
    await queryRunner.query('ALTER TABLE goods_receipt_items DROP COLUMN return_snapshot');
  }
}
