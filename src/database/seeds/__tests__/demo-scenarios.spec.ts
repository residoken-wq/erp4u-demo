import { DataSource } from 'typeorm';
import { TenantContext } from '../../../common/tenancy/tenant-context';
import { SalesService } from '../../../sales/sales.service';
import { parseScenarioOptions, runScenarios } from '../demo-scenarios';
import { demoScenarios } from '../demo-scenarios/registry';
import { salesScenarios } from '../demo-scenarios/sales';

describe('demo scenario runner', () => {
  const env = 'test';

  it('requires an explicit tenant and refuses other schemas without an override', () => {
    expect(() => parseScenarioOptions([], env)).toThrow('--tenant');
    expect(() => parseScenarioOptions(['--tenant', 'default'], env)).toThrow('--allow-non-demo');
    expect(() => parseScenarioOptions(['--tenant', 'demo_backup'], env)).toThrow('--allow-non-demo');
    expect(() => parseScenarioOptions(['--tenant', 'demo;public', '--allow-non-demo'], env)).toThrow();
    expect(parseScenarioOptions(['--tenant', 'default', '--allow-non-demo'], env).tenant)
      .toEqual({ schema: 'public', tenantId: 'default' });
    expect(() => parseScenarioOptions(['--tenant', 'demo'], ' production ')).toThrow('--allow-production');
  });

  it('plans only selected scenarios in dry-run without initializing services or writing', async () => {
    const options = parseScenarioOptions(['--tenant', 'demo', '--only', 'S05,S03', '--dry-run'], env);
    const withContext = jest.fn();
    const report = await runScenarios(options, demoScenarios, withContext);
    expect(report).toEqual([
      expect.objectContaining({ code: 'S03', status: 'planned' }),
      expect.objectContaining({ code: 'S05', status: 'planned' }),
    ]);
    expect(withContext).not.toHaveBeenCalled();
  });

  it('rejects an unimplemented code before starting the application context', async () => {
    const options = parseScenarioOptions(['--tenant', 'demo', '--only', 'S01,S06'], env);
    const withContext = jest.fn();
    await expect(runScenarios(options, demoScenarios, withContext)).rejects.toThrow('S06');
    expect(withContext).not.toHaveBeenCalled();
  });

  it('runs only the chosen scenario in tenant context and skips a completed flow', async () => {
    const options = parseScenarioOptions(['--tenant', 'tenant_demo', '--only', 'S01'], env);
    const sales = { createOrder: jest.fn(), completeOrder: jest.fn() };
    const inventory = { confirmStockExport: jest.fn() };
    const finance = { createPayment: jest.fn() };
    const findOneBy = jest.fn().mockResolvedValue({ id: 1, status: 'COMPLETED' });
    const findBy = jest.fn().mockResolvedValue([
      { code: 'DEMO-S01-GH-1', order_id: 1, note: 'DEMO-S01', status: 'SHIPPED' },
    ]);
    const getRepository = jest.fn().mockReturnValue({ findOneBy, findBy });
    const ctx = { manager: { getRepository }, sales, inventory, finance };
    const report = await runScenarios(options, salesScenarios, async run => {
      expect(TenantContext.current()).toEqual(options.tenant);
      return run(ctx as any);
    });
    expect(report).toEqual([expect.objectContaining({ code: 'S01', status: 'skipped', reason: 'đã có' })]);
    expect(findOneBy).toHaveBeenCalledWith({ order_code: 'DEMO-S01-SO', note: 'DEMO-S01' });
    expect(sales.createOrder).not.toHaveBeenCalled();
    expect(sales.completeOrder).not.toHaveBeenCalled();
    expect(inventory.confirmStockExport).not.toHaveBeenCalled();
    expect(finance.createPayment).not.toHaveBeenCalled();
  });

  it('loads the actual Nest providers without connecting to Postgres', async () => {
    const { withScenarioServices } = await import('../demo-scenarios/application');
    const initialize = jest.spyOn(DataSource.prototype, 'initialize').mockImplementation(async function () {
      return this;
    });
    const query = jest.spyOn(DataSource.prototype, 'query').mockResolvedValue([{ schema: 'demo' }]);
    const runner = {
      connect: jest.fn(),
      query: jest.fn().mockResolvedValue([{ acquired: true }]),
      release: jest.fn(),
    };
    const createQueryRunner = jest.spyOn(DataSource.prototype, 'createQueryRunner')
      .mockReturnValue(runner as any);
    try {
      await TenantContext.run({ schema: 'demo', tenantId: 'demo' }, () =>
        withScenarioServices(async ctx => {
          expect(ctx.sales).toBeInstanceOf(SalesService);
          expect(ctx.manager.connection.options).toMatchObject({
            schema: 'demo', migrationsRun: false, synchronize: false, installExtensions: false,
          });
        }));
      expect(query).toHaveBeenCalledTimes(1);
      expect(runner.release).toHaveBeenCalledTimes(1);
    } finally {
      initialize.mockRestore();
      query.mockRestore();
      createQueryRunner.mockRestore();
    }
  });
});
