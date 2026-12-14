import { MigrationInterface, QueryRunner } from 'typeorm';
import { EncryptionTransformer } from '../../common/encryption/encryption.transformer';
import { customerPhoneHash } from '../../customers/customer-phone-hash';

export class CustomerPhoneHash1795478820000 implements MigrationInterface {
  name = 'CustomerPhoneHash1795478820000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // The migration runner sets search_path to the schema being migrated.
    await queryRunner.query(`ALTER TABLE "customers" ADD COLUMN "phone_hash" varchar(64)`);

    const encryption = new EncryptionTransformer();
    const batchSize = 500;
    let lastId: number | null = null;
    while (true) {
      const rows: { id: number; phone: string }[] = await queryRunner.query(
        `SELECT "id", "phone" FROM "customers"
         WHERE "phone" IS NOT NULL AND ($1::integer IS NULL OR "id" > $1)
         ORDER BY "id" LIMIT $2`,
        [lastId, batchSize],
      );
      if (rows.length === 0) break;

      const hashes = rows.map(({ phone }) => {
        const decrypted = encryption.from(phone);
        if (decrypted === phone && /^[a-f\d]{24}:[a-f\d]{32}:(?:[a-f\d]{2})+$/i.test(phone)) {
          throw new Error('Could not decrypt a customer phone during hash backfill');
        }
        return customerPhoneHash(decrypted);
      });
      await queryRunner.query(
        `UPDATE "customers" AS c SET "phone_hash" = batch.hash
         FROM unnest($1::integer[], $2::varchar[]) AS batch(id, hash)
         WHERE c."id" = batch.id`,
        [rows.map(({ id }) => id), hashes],
      );
      lastId = rows[rows.length - 1].id;
      if (rows.length < batchSize) break;
    }

    await queryRunner.query(`CREATE INDEX "IDX_customers_phone_hash" ON "customers" ("phone_hash")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_customers_phone_hash"`);
    await queryRunner.query(`ALTER TABLE "customers" DROP COLUMN "phone_hash"`);
  }
}
