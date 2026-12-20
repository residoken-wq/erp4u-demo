import { Module } from '@nestjs/common';
import { LazyModuleLoader, NestFactory } from '@nestjs/core';
import { DataSource, DataSourceOptions } from 'typeorm';
import { quoteSchemaIdentifier, TenantContext } from '../../../common/tenancy/tenant-context';
import { validateSecurityConfig } from '../../../common/security/secrets';
import { CustomersService } from '../../../customers/customers.service';
import { Erp4uCoreModule } from '../../../erp4u-core.module';
import { CashAccountsService } from '../../../finance/cash-accounts.service';
import { FinanceService } from '../../../finance/finance.service';
import { InventoryService } from '../../../inventory/inventory.service';
import { SalesService } from '../../../sales/sales.service';
import { PfoDemandService } from '../../../planning/pfo-demand.service';
import { PfoExecutionService } from '../../../planning/pfo-execution.service';
import { PfoSourcingService } from '../../../planning/pfo-sourcing.service';
import { ProductionService } from '../../../production/production.service';
import { PurchasingService } from '../../../purchasing/purchasing.service';
import { AccountingPeriodService } from '../../../finance/accounting-periods.service';
import { PurchaseReturnsService } from '../../../inventory/purchase-returns.service';
import { SalesReturnService } from '../../../sales/sales-return.service';
import { DiscussionsService } from '../../../discussions/discussions.service';
import { MarketingService } from '../../../marketing/marketing.service';
import { HrService } from '../../../hr/hr.service';
import { InventorySamplesService } from '../../../inventory/samples/inventory-samples.service';
import { ProjectsService } from '../../../projects/projects.service';
import { TasksService } from '../../../tasks/tasks.service';
import type { DemoScenarioContext } from './registry';

@Module({})
class ScenarioCliModule {}

export async function withScenarioServices<Result>(
  run: (ctx: DemoScenarioContext) => Promise<Result>,
): Promise<Result> {
  const { schema } = TenantContext.current();
  const app = await NestFactory.createApplicationContext(ScenarioCliModule, { abortOnError: false });
  let dataSource: DataSource | undefined;
  try {
    validateSecurityConfig();
    // Lazy modules provide real services without running core boot hooks, which
    // perform tenant seeding and DDL on the default schema.
    const module = await app.get(LazyModuleLoader).load(() => Erp4uCoreModule.forRoot({
      dataSourceFactory: async options => {
        dataSource = new DataSource({
          ...options,
          schema,
          synchronize: false,
          migrationsRun: false,
          installExtensions: false,
          // Keep unqualified SQL in the target schema even if a table is missing.
          extra: {
            options: `-c search_path=${quoteSchemaIdentifier(schema)}`,
            connectionTimeoutMillis: 5_000,
            statement_timeout: 60_000,
          },
        } as DataSourceOptions);
        await dataSource.initialize();
        return dataSource;
      },
    }));
    const ds = module.get(DataSource, { strict: false });
    const [schemaCheck] = await ds.query('SELECT current_schema() AS schema');
    if (schemaCheck?.schema !== schema) throw new Error(`Schema ${schema} không tồn tại hoặc không truy cập được.`);

    // Hold a tenant-wide lock on a separate connection because services manage
    // their own transactions. Release it on every exit path.
    const lock = ds.createQueryRunner();
    await lock.connect();
    try {
      const [result] = await lock.query(
        'SELECT pg_try_advisory_lock(hashtext($1), hashtext($2)) AS acquired',
        ['demo:seed-scenarios', schema],
      );
      if (!result.acquired) throw new Error(`Kịch bản demo đang chạy trên schema ${schema}.`);
      try {
        return await run({
          manager: ds.manager,
          sales: module.get(SalesService, { strict: false }),
          inventory: module.get(InventoryService, { strict: false }),
          customers: module.get(CustomersService, { strict: false }),
          finance: module.get(FinanceService, { strict: false }),
          cashAccounts: module.get(CashAccountsService, { strict: false }),
          demand: module.get(PfoDemandService, { strict: false }),
          execution: module.get(PfoExecutionService, { strict: false }),
          sourcing: module.get(PfoSourcingService, { strict: false }),
          production: module.get(ProductionService, { strict: false }),
          purchasing: module.get(PurchasingService, { strict: false }),
          salesReturns: module.get(SalesReturnService, { strict: false }),
          purchaseReturns: module.get(PurchaseReturnsService, { strict: false }),
          periods: module.get(AccountingPeriodService, { strict: false }),
          marketing: module.get(MarketingService, { strict: false }),
          hr: module.get(HrService, { strict: false }),
          projects: module.get(ProjectsService, { strict: false }),
          tasks: module.get(TasksService, { strict: false }),
          discussions: module.get(DiscussionsService, { strict: false }),
          samples: module.get(InventorySamplesService, { strict: false }),
          now: new Date(),
        });
      } finally {
        await lock.query('SELECT pg_advisory_unlock(hashtext($1), hashtext($2))',
          ['demo:seed-scenarios', schema]);
      }
    } finally {
      await lock.release();
    }
  } finally {
    try {
      await app.close();
    } finally {
      if (dataSource?.isInitialized) await dataSource.destroy();
    }
  }
}
