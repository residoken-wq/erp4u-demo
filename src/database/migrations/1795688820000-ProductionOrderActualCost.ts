import { MigrationInterface, QueryRunner } from 'typeorm';

export class ProductionOrderActualCost1795688820000 implements MigrationInterface {
    name = 'ProductionOrderActualCost1795688820000';

    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `ALTER TABLE "production_orders" ADD "actual_material_cost" numeric(18,4), ADD "actual_quantity" numeric(15,2), ADD "actual_unit_cost" numeric(18,4), ADD "cost_snapshot" jsonb`,
        );
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(
            `ALTER TABLE "production_orders" DROP COLUMN "cost_snapshot", DROP COLUMN "actual_unit_cost", DROP COLUMN "actual_quantity", DROP COLUMN "actual_material_cost"`,
        );
    }
}
