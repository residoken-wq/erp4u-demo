import { MigrationInterface, QueryRunner } from 'typeorm';

export class PortalLinkIssuedAt1796148820000 implements MigrationInterface {
    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query('ALTER TABLE "suppliers" ADD "portal_issued_at" timestamptz NOT NULL DEFAULT now()');
        await queryRunner.query('ALTER TABLE "purchase_orders" ADD "portal_issued_at" timestamptz NOT NULL DEFAULT now()');
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query('ALTER TABLE "purchase_orders" DROP COLUMN "portal_issued_at"');
        await queryRunner.query('ALTER TABLE "suppliers" DROP COLUMN "portal_issued_at"');
    }
}
