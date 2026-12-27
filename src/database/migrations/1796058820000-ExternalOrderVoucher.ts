import { MigrationInterface, QueryRunner } from 'typeorm';

export class ExternalOrderVoucher1796058820000 implements MigrationInterface {
    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query('ALTER TABLE "transactions" ADD "is_external_order" boolean NOT NULL DEFAULT false');
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query('ALTER TABLE "transactions" DROP COLUMN "is_external_order"');
    }
}
