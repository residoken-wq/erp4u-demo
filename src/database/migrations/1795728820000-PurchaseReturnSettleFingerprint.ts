import { MigrationInterface, QueryRunner } from 'typeorm';

export class PurchaseReturnSettleFingerprint1795728820000 implements MigrationInterface {
    name = 'PurchaseReturnSettleFingerprint1795728820000';

    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `ALTER TABLE "purchase_returns" ADD "settle_request_fingerprint" character varying(64)`,
        );
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `ALTER TABLE "purchase_returns" DROP COLUMN "settle_request_fingerprint"`,
        );
    }
}
