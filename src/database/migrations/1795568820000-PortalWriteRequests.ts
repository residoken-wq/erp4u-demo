import { MigrationInterface, QueryRunner } from 'typeorm';

export class PortalWriteRequests1795568820000 implements MigrationInterface {
    name = 'PortalWriteRequests1795568820000';

    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            CREATE TABLE "portal_write_requests" (
                "key_hash" character varying(64) NOT NULL,
                "request_hash" character varying(64) NOT NULL,
                "response" jsonb NOT NULL,
                "created_at" TIMESTAMP NOT NULL DEFAULT now(),
                CONSTRAINT "PK_portal_write_requests" PRIMARY KEY ("key_hash")
            )
        `);
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query('DROP TABLE "portal_write_requests"');
    }
}
