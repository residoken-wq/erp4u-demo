import 'dotenv/config';
import { DataSource } from 'typeorm';
import { installTenantConnectionHook } from '../../common/tenancy/tenant-connection.hook';
import { TenantContext } from '../../common/tenancy/tenant-context';
import { buildDataSourceOptions } from '../data-source';
import {
  createDemoEnforceRepositories,
  formatDemoEnforceReport,
  parseDemoEnforceArgs,
  seedDemoEnforce,
  validateDemoEnforceSafety,
} from './demo-enforce.seed';

async function main() {
  const args = parseDemoEnforceArgs(process.argv.slice(2));
  const config = validateDemoEnforceSafety(args, process.env);

  console.log('====================================================');
  console.log(
    `[demo:seed-enforce] Tenant=${config.tenantContext.tenantId}, Schema=${config.tenantContext.schema}, Mode=${config.dryRun ? 'DRY-RUN (no writes)' : 'APPLY'}, GrantPackages=${config.grantPackages ? 'YES' : 'NO'}`,
  );
  console.log('====================================================');

  const dataSource = new DataSource(
    buildDataSourceOptions(process.env, {
      migrationsRun: false,
      synchronize: false,
    }),
  );

  await dataSource.initialize();
  installTenantConnectionHook(dataSource);

  try {
    const schemaCheck = await dataSource.query(
      `SELECT schema_name FROM information_schema.schemata WHERE schema_name = $1`,
      [config.tenantContext.schema],
    );
    if (!Array.isArray(schemaCheck) || schemaCheck.length === 0) {
      throw new Error(
        `Schema "${config.tenantContext.schema}" không tồn tại trong database.`,
      );
    }

    const result = await TenantContext.run(config.tenantContext, async () => {
      const repos = createDemoEnforceRepositories(dataSource);
      return seedDemoEnforce(repos, config);
    });

    for (const line of formatDemoEnforceReport(result)) {
      console.log(line);
    }
    console.log('====================================================');
  } finally {
    await dataSource.destroy();
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[demo:seed-enforce] LỖI: ${message}`);
  process.exit(1);
});
