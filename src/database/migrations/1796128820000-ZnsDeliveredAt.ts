import { MigrationInterface, QueryRunner } from 'typeorm';

const msgIdIndex = 'IDX_89137d53cd05a98b6a47f81293';

export class ZnsDeliveredAt1796128820000 implements MigrationInterface {
  name = 'ZnsDeliveredAt1796128820000';

  private async currentSchema(runner: QueryRunner): Promise<string> {
    const [{ schema }] = await runner.query(
      'SELECT pg_catalog.quote_ident(current_schema()) AS schema',
    );
    if (!schema) throw new Error('Cannot run ZnsDeliveredAt without a current schema');
    return schema;
  }

  async up(runner: QueryRunner): Promise<void> {
    const schema = await this.currentSchema(runner);
    await runner.query(`ALTER TABLE ${schema}."zns_message_logs" ADD "delivered_at" timestamptz`);
    await runner.query(`ALTER TABLE ${schema}."zalo_api_configs" ADD "oa_secret_key" character varying`);
    await runner.query(`CREATE INDEX "${msgIdIndex}" ON ${schema}."zns_message_logs" ("msg_id")`);
  }

  async down(runner: QueryRunner): Promise<void> {
    const schema = await this.currentSchema(runner);
    await runner.query(`DROP INDEX ${schema}."${msgIdIndex}"`);
    await runner.query(`ALTER TABLE ${schema}."zalo_api_configs" DROP COLUMN "oa_secret_key"`);
    await runner.query(`ALTER TABLE ${schema}."zns_message_logs" DROP COLUMN "delivered_at"`);
  }
}
