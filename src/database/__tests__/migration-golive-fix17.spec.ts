import { DataSource, QueryRunner } from 'typeorm';
import { ENTITIES } from '../entities';
import { PayslipWorkSummary1795678820000 } from '../migrations/1795678820000-PayslipWorkSummary';

describe('PayslipWorkSummary migration (1795678820000)', () => {
  it('registers work_days_source and overtime_hours at the end of payslips entity', async () => {
    const ds = new DataSource({
      type: 'postgres',
      entities: ENTITIES,
    });
    await (ds as any).buildMetadatas();

    const meta = ds.getMetadata('payslips');
    const colNames = meta.columns.map((c) => c.databaseName);
    expect(colNames.slice(-2)).toEqual(['work_days_source', 'overtime_hours']);

    const sourceCol = meta.columns.find((c) => c.databaseName === 'work_days_source');
    expect(sourceCol?.isNullable).toBe(true);
    expect(sourceCol?.length).toBe('50');

    const otCol = meta.columns.find((c) => c.databaseName === 'overtime_hours');
    expect(otCol?.isNullable).toBe(false);
    expect(otCol?.default).toBe(0);
  });

  it('adds and drops work_days_source and overtime_hours cleanly', async () => {
    const migration = new PayslipWorkSummary1795678820000();
    const queries: string[] = [];
    const runner = {
      query: async (sql: string) => {
        queries.push(sql);
        return [];
      },
    } as unknown as QueryRunner;

    await migration.up(runner);
    await migration.down(runner);

    expect(queries[0]).toContain('ADD "work_days_source" character varying(50)');
    expect(queries[0]).toContain('ADD "overtime_hours" numeric(6,2) NOT NULL DEFAULT \'0\'');
    expect(queries[1]).toContain('DROP COLUMN "overtime_hours"');
    expect(queries[1]).toContain('DROP COLUMN "work_days_source"');
  });
});
