import { Injectable, Logger } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { TenantSeeder } from '../common/tenancy/tenant-seeder.interface';
import { getTemplateByCode } from './cost-formula/cost-formula.catalog';
import { formatFormula } from './cost-formula/cost-formula.evaluator';
import { validateFormula } from './cost-formula/cost-formula.validator';
import { CostFormulaScope } from './cost-formula/cost-formula.types';

export const DEFAULT_TRANSACTION_CATEGORIES: ReadonlyArray<{
  name: string;
  type: 'INCOME' | 'EXPENSE';
}> = [
  { name: 'Thu bán hàng', type: 'INCOME' },
  { name: 'Thu khác', type: 'INCOME' },
  { name: 'Chi mua hàng', type: 'EXPENSE' },
  { name: 'Chi lương', type: 'EXPENSE' },
  { name: 'Chi vận hành', type: 'EXPENSE' },
  { name: 'Chi khác', type: 'EXPENSE' },
];

const WAC_TEMPLATE_CODE = 'WAC_EXCL_VAT';
export const DEFAULT_COST_FORMULAS: ReadonlyArray<{
  code: string;
  name: string;
  scope: CostFormulaScope;
}> = [
  { code: 'WAC_DEFAULT_MATERIAL', name: 'Bình quân gia quyền', scope: 'MATERIAL_PURCHASE' },
  { code: 'WAC_DEFAULT_OUTSOURCING', name: 'Bình quân gia quyền', scope: 'PRODUCT_OUTSOURCING' },
];

/**
 * Seeds first-day defaults for a brand-new tenant. Idempotent: each part only writes
 * when its tables are completely empty (formulas: also only when no stock document exists,
 * so an old tenant that deliberately has no formula is never switched to costing).
 * Serialised per schema with an advisory lock (runs on every boot when SEED_ON_BOOT).
 */
@Injectable()
export class NewTenantDefaultsSeedService implements TenantSeeder {
  readonly name = 'new-tenant-defaults-seed';
  private readonly logger = new Logger(NewTenantDefaultsSeedService.name);

  constructor(private readonly dataSource: DataSource) {}

  async seed(): Promise<void> {
    if (process.env.NODE_ENV === 'test' && process.env.SEED_NEW_TENANT_DEFAULTS !== 'true') {
      return;
    }
    await this.dataSource.transaction(async (manager) => {
      await manager.query(
        "SELECT pg_advisory_xact_lock(hashtext('new-tenant-defaults'), hashtext(current_schema()))",
      );
      await this.seedCategories(manager);
      await this.seedCostFormulas(manager);
    });
  }

  private async isEmpty(manager: EntityManager, table: string): Promise<boolean> {
    const rows = await manager.query(`SELECT 1 FROM "${table}" LIMIT 1`);
    return rows.length === 0;
  }

  private async seedCategories(manager: EntityManager): Promise<void> {
    if (!(await this.isEmpty(manager, 'transaction_categories'))) return;
    for (const c of DEFAULT_TRANSACTION_CATEGORIES) {
      await manager.query(
        'INSERT INTO "transaction_categories" ("name", "type") VALUES ($1, $2)',
        [c.name, c.type],
      );
    }
    this.logger.log(`Seeded ${DEFAULT_TRANSACTION_CATEGORIES.length} transaction categories.`);
  }

  private async seedCostFormulas(manager: EntityManager): Promise<void> {
    for (const table of [
      'cost_formula_definitions',
      'goods_receipts',
      'goods_issues',
      'inventory_vouchers',
    ]) {
      if (!(await this.isEmpty(manager, table))) return;
    }
    const tpl = getTemplateByCode(WAC_TEMPLATE_CODE);
    if (!tpl) return;
    for (const f of DEFAULT_COST_FORMULAS) {
      const validation = validateFormula(tpl.ast, f.scope);
      if (!validation.valid) {
        this.logger.error(`Default cost formula ${f.code} failed validation; skipped.`);
        continue;
      }
      const defRows = await manager.query(
        `INSERT INTO "cost_formula_definitions" ("code", "name", "target_scope", "is_active")
         VALUES ($1, $2, $3, true) RETURNING "id"`,
        [f.code, f.name, f.scope],
      );
      const formulaId = defRows[0].id;
      const verRows = await manager.query(
        `INSERT INTO "cost_formula_versions"
           ("formula_id", "version_no", "ast_json", "expression_text", "status", "effective_from", "created_by")
         VALUES ($1, 1, $2::jsonb, $3, 'ACTIVE', now(), 'system') RETURNING "id"`,
        [formulaId, JSON.stringify(tpl.ast), formatFormula(tpl.ast)],
      );
      await manager.query(
        'UPDATE "cost_formula_definitions" SET "current_version_id" = $1 WHERE "id" = $2',
        [verRows[0].id, formulaId],
      );
    }
    this.logger.log('Seeded default weighted-average cost formulas.');
  }
}
