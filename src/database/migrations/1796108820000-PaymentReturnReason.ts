import { MigrationInterface, QueryRunner } from 'typeorm';

export class PaymentReturnReason1796108820000 implements MigrationInterface {
    async up(runner: QueryRunner) {
        await runner.query('ALTER TABLE "transactions" ADD "payment_return_reason" text');
    }

    async down(runner: QueryRunner) {
        await runner.query('ALTER TABLE "transactions" DROP COLUMN "payment_return_reason"');
    }
}
