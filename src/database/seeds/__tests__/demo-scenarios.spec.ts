import { DataSource } from 'typeorm';
import { TenantContext } from '../../../common/tenancy/tenant-context';
import { SalesService } from '../../../sales/sales.service';
import { parseScenarioOptions, runScenarios } from '../demo-scenarios';
import { periodCloseScenario } from '../demo-scenarios/period-close';
import { demoScenarios } from '../demo-scenarios/registry';
import { salesScenarios } from '../demo-scenarios/sales';
import { receivePurchase, SupplyScenarioContext } from '../demo-scenarios/supply';

describe('demo scenario runner', () => {
  const env = 'test';

  it.each([{ material_id: 12 }, { product_id: 12 }])(
    'loads PO items before receiving %j after a status transition',
    async item => {
      const findOneOrFail = jest.fn().mockResolvedValue({
        id: 5, items: [{ id: 20, ...item }],
      });
      const createGoodsReceiptDraft = jest.fn().mockResolvedValue({ id: 30, status: 'DRAFT' });
      const confirmReceipt = jest.fn();
      const ctx = {
        manager: {
          getRepository: jest.fn()
            .mockReturnValueOnce({ findOneOrFail })
            .mockReturnValueOnce({ findOneBy: jest.fn().mockResolvedValue(null) }),
        },
        purchasing: { createGoodsReceiptDraft },
        inventory: { confirmReceipt },
      } as unknown as SupplyScenarioContext;

      await expect(receivePurchase(ctx, 5, 'DEMO-PNK', item, 3, '2026-11-10', 'KHO_TEST'))
        .resolves.toBe(30);
      expect(findOneOrFail).toHaveBeenCalledWith({ where: { id: 5 }, relations: ['items'] });
      expect(createGoodsReceiptDraft).toHaveBeenCalledWith(5, {
        note: 'DEMO-PNK', items: [{ po_item_id: 20, quantity: 3 }],
      });
      expect(confirmReceipt).toHaveBeenCalledWith(
        30, { actual_receive_date: '2026-11-10' }, 'KHO_TEST', expect.any(String),
      );
    },
  );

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
    const options = parseScenarioOptions(['--tenant', 'demo', '--only', 'S01,S99'], env);
    const withContext = jest.fn();
    await expect(runScenarios(options, demoScenarios, withContext)).rejects.toThrow('S99');
    expect(withContext).not.toHaveBeenCalled();
  });

  it('runs S08 last even when the selected codes and registry put it first', async () => {
    const options = parseScenarioOptions(['--tenant', 'demo', '--only', 'S08,S06,S07'], env);
    const calls: string[] = [];
    const scenarios = ['S08', 'S06', 'S07'].map(code => ({
      code, title: code, async run() {
        calls.push(code);
        return 'created' as const;
      },
    }));
    const report = await runScenarios(options, scenarios, run => run(undefined));
    expect(calls).toEqual(['S06', 'S07', 'S08']);
    expect(report.map(row => row.code)).toEqual(calls);
  });

  it('leaves opt-in period close out of a run without --only', async () => {
    const options = parseScenarioOptions(['--tenant', 'demo', '--dry-run'], env);
    const report = await runScenarios(options, demoScenarios, jest.fn());
    expect(report.map(row => row.code)).toEqual(['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S09', 'S10', 'S11', 'S12', 'S13']);
    expect(report.find(row => row.code === 'S13')).toMatchObject({ status: 'planned' });
    expect(demoScenarios[demoScenarios.length - 3].code).toBe('S12');
    expect(demoScenarios[demoScenarios.length - 2].code).toBe('S13');
    expect(demoScenarios[demoScenarios.length - 1]).toMatchObject({ code: 'S08', optIn: true });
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

  it('stops S08 before any write when an earlier period is still open', async () => {
    const write = jest.fn();
    const periodRepo = {
      existsBy: jest.fn().mockResolvedValue(false),
      find: jest.fn().mockResolvedValue([
        { period_key: '2026-09', status: 'LOCKED' },
        { period_key: '2026-10', status: 'OPEN' },
      ]),
    };
    const txQuery = {
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([{ month: '2026-08' }, { month: '2026-09' }]),
    };
    const manager = {
      getRepository: jest.fn((entity: { name: string }) => entity.name === 'Transaction'
        ? { createQueryBuilder: () => txQuery } : periodRepo),
      save: write, insert: write, query: write,
    };
    const periods = { getPeriodDetail: write, saveReconciliation: write, lockPeriod: write };
    const ctx = { manager, periods, cashAccounts: {}, now: new Date('2026-12-06T03:00:00Z') };

    await expect(periodCloseScenario.run(ctx as never)).rejects.toThrow('2026-08, 2026-10');
    expect(txQuery.where).toHaveBeenCalledWith(expect.any(String), { periodKey: '2026-11' });
    expect(write).not.toHaveBeenCalled();
  });
});
