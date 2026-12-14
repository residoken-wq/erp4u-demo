import { MigrationInterface, QueryRunner } from 'typeorm';

export class BackfillPurchaseVatBasis1795388820000 implements MigrationInterface {
  name = 'BackfillPurchaseVatBasis1795388820000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "goods_receipts"
        ADD COLUMN "vat_basis" character varying(10),
        ADD COLUMN "payable_amount" numeric(15, 2)
    `);

    const [{ basis }] = await queryRunner.query(`
      SELECT CASE WHEN (
        SELECT upper(trim("value")) FROM "system_configs" WHERE "key" = 'PURCHASE_VAT_BASIS'
      ) = 'PRE_VAT' THEN 'PRE_VAT' ELSE 'POST_VAT' END AS basis
    `);

    for (const table of ['purchase_orders', 'goods_receipts', 'purchase_returns']) {
      await queryRunner.query(
        `UPDATE "${table}" SET "vat_basis" = $1 WHERE "vat_basis" IS NULL`,
        [basis],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Giữ cơ sở đã chốt trên PO và phiếu trả khi hạ phiên bản.
    await queryRunner.query(`
      ALTER TABLE "goods_receipts" DROP COLUMN "payable_amount", DROP COLUMN "vat_basis"
    `);
  }
}
