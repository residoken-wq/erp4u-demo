import 'dotenv/config';
import { DataSource } from 'typeorm';
import { installTenantConnectionHook } from '../../common/tenancy/tenant-connection.hook';
import { TenantContext } from '../../common/tenancy/tenant-context';
import { buildDataSourceOptions } from '../data-source';
import {
  createDemoEnforceRepositories,
  parseDemoEnforceArgs,
  seedDemoEnforce,
  validateDemoEnforceSafety,
} from './demo-enforce.seed';

async function main() {
  const args = parseDemoEnforceArgs(process.argv.slice(2));
  const config = validateDemoEnforceSafety(args, process.env);

  console.log('====================================================');
  console.log(
    `[demo:seed-enforce] Tenant=${config.tenantContext.tenantId}, Schema=${config.tenantContext.schema}, Mode=${config.dryRun ? 'DRY-RUN (no writes)' : 'APPLY'}`,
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

    for (const item of result.plan) {
      const prefix = result.dryRun ? '[DRY-RUN] ' : '';
      const suffix = item.detail ? ` (${item.detail})` : '';
      console.log(`${prefix}[${item.action}] ${item.entity}: ${item.identifier}${suffix}`);
    }

    console.log('----------------------------------------------------');
    console.log(
      `Tổng kết (${result.dryRun ? 'DRY-RUN' : 'APPLIED'}): CREATE=${result.counts.created}, UPDATE=${result.counts.updated}, SKIP=${result.counts.skipped}`,
    );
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
