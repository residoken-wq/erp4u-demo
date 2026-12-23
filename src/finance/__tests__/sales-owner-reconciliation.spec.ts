import { aggregateBuilder } from './finance-aggregate.mock';
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { SalesOwnerScopeService } from '../../system/sales-owner-scope.service';
import { SystemService } from '../../system/system.service';
import { FinanceService } from '../finance.service';

describe('Sales owner receipt reconciliation', () => {
  const actor = { id: 12, groupId: 1 };
  const manager = { id: 20, groupId: 2 };
  const orders = [
    { order_code: 'SO-DEMO-01', assigned_to_id: 12 },
    { order_code: 'SO-DEMO-02', assigned_to_id: 31 },
    { order_code: 'SO-DEMO-03', assigned_to_id: null },
  ];
  const receipt = (id: number, reference_code: string | null, amount: number, allocations?: object[]) => ({
    id, reference_code, amount, allocations, reference_type: 'SALES', type: 'INCOME',
    status: 'COMPLETED', is_accounting: true, description: 'Demo private memo',
  });
  const rows = [
    receipt(1, 'SO-DEMO-01', 30),
    receipt(2, null, 25, [{ refCode: 'SO-DEMO-01', amount: 25 }]),
    receipt(3, 'SO-DEMO-01', 90, [
      { refCode: 'SO-DEMO-01', amount: 20 }, { refCode: 'SO-DEMO-02', amount: 70 },
    ]),
    receipt(4, 'SO-DEMO-03', 15),
    receipt(5, 'SO-DEMO-MISSING', 10, [{ refCode: 'SO-DEMO-01', amount: 10 }]),
  ];
  let enabled: boolean;
  const scope = new SalesOwnerScopeService(
    { getValue: async () => String(enabled) } as unknown as SystemService,
    { hasAny: async (group: number) => group === manager.groupId } as unknown as PermissionCacheService,
  );
  const finance = new FinanceService(
    { find: async () => rows, createQueryBuilder: aggregateBuilder(rows) } as any, undefined,
    { find: async () => orders } as any, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, scope,
  );

  it('preserves the system total for SALES_SCOPE_ALL and uses only visible documents for the restricted total', async () => {
    enabled = false;
    const system = await finance.getFinancialReport(undefined, undefined, actor);
    enabled = true;
    const all = await finance.getFinancialReport(undefined, undefined, manager);
    const limited = await finance.getFinancialReport(undefined, undefined, actor);
    expect(all).toEqual(system);
    expect(all.summary.income).toBe(170);
    expect(limited.transactions.map(row => row.id)).toEqual([1, 2]);
    expect(limited.summary.income).toBe(55);
    expect(limited.summary.income).toBeLessThanOrEqual(all.summary.income);
    expect((await finance.getFinancialReport(undefined, undefined, null)).transactions).toEqual([]);
  });

  it('projects only the order allocation of a mixed receipt and hides unresolved references', async () => {
    const projected = await finance.projectOrderTransactions(rows as any, 'SO-DEMO-01', actor.id);
    expect(projected.map(row => row.id)).toEqual([1, 2, 3]);
    expect(projected[2]).toMatchObject({ amount: 20, allocated_amount: 20, reference_code: 'SO-DEMO-01' });
    expect(projected[2]).not.toHaveProperty('description');
    expect(projected[2]).not.toHaveProperty('allocations');
  });
});
