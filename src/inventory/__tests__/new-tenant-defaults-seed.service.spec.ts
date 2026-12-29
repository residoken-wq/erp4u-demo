import {
  NewTenantDefaultsSeedService,
  DEFAULT_TRANSACTION_CATEGORIES,
} from '../new-tenant-defaults-seed.service';
import { validateFormula } from '../cost-formula/cost-formula.validator';

type Tables = Record<string, number>;

function build(tables: Tables) {
  const inserts: { sql: string; params: any[] }[] = [];
  let nextId = 1;
  const manager = {
    query: jest.fn(async (sql: string, params: any[] = []) => {
      const sel = /^SELECT 1 FROM "(\w+)"/.exec(sql);
      if (sel) return (tables[sel[1]] ?? 0) > 0 ? [{ '?column?': 1 }] : [];
      if (sql.startsWith('INSERT')) {
        inserts.push({ sql, params });
        const t = /INSERT INTO "(\w+)"/.exec(sql)![1];
        tables[t] = (tables[t] ?? 0) + 1;
        return [{ id: nextId++ }];
      }
      return [];
    }),
  };
  const ds: any = { transaction: (fn: any) => fn(manager) };
  return { svc: new NewTenantDefaultsSeedService(ds), inserts, manager };
}
const into = (ins: any[], t: string) => ins.filter((i) => i.sql.includes(`"${t}"`));

describe('NewTenantDefaultsSeedService', () => {
  beforeAll(() => {
    process.env.SEED_NEW_TENANT_DEFAULTS = 'true';
  });

  it('seeds an empty tenant, takes advisory lock', async () => {
    const { svc, inserts, manager } = build({});
    await svc.seed();
    expect(into(inserts, 'transaction_categories')).toHaveLength(DEFAULT_TRANSACTION_CATEGORIES.length);
    expect(into(inserts, 'cost_formula_definitions')).toHaveLength(2);
    expect(into(inserts, 'cost_formula_versions')).toHaveLength(2);
    expect(manager.query.mock.calls[0][0]).toContain('pg_advisory_xact_lock');
  });

  it('second run adds nothing', async () => {
    const tables: Tables = {};
    const first = build(tables);
    await first.svc.seed();
    const second = build(tables);
    await second.svc.seed();
    expect(second.inserts).toHaveLength(0);
  });

  it('one existing category -> no categories added', async () => {
    const { svc, inserts } = build({ transaction_categories: 1 });
    await svc.seed();
    expect(into(inserts, 'transaction_categories')).toHaveLength(0);
    expect(into(inserts, 'cost_formula_definitions')).toHaveLength(2);
  });

  it.each(['goods_receipts', 'goods_issues', 'inventory_vouchers'])(
    'existing %s -> no formula seeded',
    async (t) => {
      const { svc, inserts } = build({ [t]: 1 });
      await svc.seed();
      expect(into(inserts, 'cost_formula_definitions')).toHaveLength(0);
      expect(into(inserts, 'transaction_categories')).toHaveLength(6);
    },
  );

  it('seeded AST passes the real validator for both scopes', async () => {
    const { svc, inserts } = build({});
    await svc.seed();
    const vers = into(inserts, 'cost_formula_versions');
    const scopes = ['MATERIAL_PURCHASE', 'PRODUCT_OUTSOURCING'] as const;
    vers.forEach((v, i) => {
      expect(validateFormula(JSON.parse(v.params[1]), scopes[i]).valid).toBe(true);
    });
  });
});
