import { BadRequestException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { InventoryStock } from '../inventory-stock.entity';
import { StockHistory } from '../stock-history.entity';
import { evaluateFormulaDetailed } from './cost-formula.evaluator';
import { CostFormulaAstNode, CostFormulaScope } from './cost-formula.types';
import { CostFormulaVersion } from './entities/cost-formula-version.entity';

export interface EvaluatedItemCostResult {
  costBefore: number;
  costAfter: number;
  unitCost: number;
  formulaVersionId: number;
  snapshot: Record<string, unknown>;
}

export const COST_FORMULA_VAT_MODE = 'COST_FORMULA_VAT_MODE';
export type CostFormulaVatMode = 'EXCLUDE' | 'INCLUDE';

export async function getCostFormulaVatMode(
  systemService?: { getValue?: (key: string) => Promise<string | null> },
): Promise<CostFormulaVatMode> {
  const value = await systemService?.getValue?.(COST_FORMULA_VAT_MODE);
  return value === 'INCLUDE' ? 'INCLUDE' : 'EXCLUDE';
}

function referencesVatRate(node: CostFormulaAstNode): boolean {
  switch (node.type) {
    case 'var':
      return node.code === 'vat_rate';
    case 'binary':
      return referencesVatRate(node.left) || referencesVatRate(node.right);
    case 'unary':
      return referencesVatRate(node.arg);
    case 'call':
      return node.args.some(referencesVatRate);
    case 'literal':
      return false;
  }
}

export function getReceiptUnitPrice(
  preVatUnitPrice: number,
  vatRate: number,
  mode: CostFormulaVatMode,
): number {
  return mode === 'INCLUDE'
    ? preVatUnitPrice + (preVatUnitPrice * vatRate) / 100
    : preVatUnitPrice;
}

export function getCostFormulaUnitPrice(
  ast: CostFormulaAstNode,
  unitPrice: number,
  vatRate: number,
  mode: CostFormulaVatMode,
): number {
  return referencesVatRate(ast) ? unitPrice : getReceiptUnitPrice(unitPrice, vatRate, mode);
}

/**
 * Computes total good-warehouse stock before import (excluding KHO_MAU and KHO_LOI),
 * preserving negative balances for cost formula inputs.
 */
export async function computeGoodStockBefore(
  stockRepo: Pick<Repository<InventoryStock>, 'find'>,
  itemType: 'PRODUCT' | 'MATERIAL',
  itemId: number,
): Promise<{ rawStockBefore: number; stockBefore: number }> {
  const allStocks = await stockRepo.find({
    where: { item_type: itemType, item_id: itemId },
  });
  const stockHundredths = (allStocks || [])
    .filter((s) => s.warehouse_code !== 'KHO_MAU' && s.warehouse_code !== 'KHO_LOI')
    .reduce((sum, s) => sum + BigInt(Math.round(Number(s.quantity || 0) * 100)), 0n);
  const rawStockBefore = Number(stockHundredths) / 100;
  return {
    rawStockBefore,
    stockBefore: rawStockBefore,
  };
}

/**
 * Allocates receipt shipping fee across receipt lines proportionally by line value,
 * falling back to quantity when total value is 0 (and equal split when quantity is 0).
 */
export function allocateShippingFee(
  shippingFee: number,
  lines: Array<{ value: number; quantity: number }>,
): number[] {
  const totalShip = Number(shippingFee || 0);
  if (!Number.isFinite(totalShip) || totalShip <= 0 || lines.length === 0) {
    return lines.map(() => 0);
  }

  let weights = lines.map((l) => Math.max(0, Number(l.value || 0)));
  let totalWeight = weights.reduce((sum, w) => sum + w, 0);

  if (totalWeight <= 0) {
    weights = lines.map((l) => Math.max(0, Number(l.quantity || 0)));
    totalWeight = weights.reduce((sum, w) => sum + w, 0);
  }

  if (totalWeight <= 0) {
    weights = lines.map(() => 1);
    totalWeight = lines.length;
  }

  let lastPositiveIdx = -1;
  for (let i = 0; i < weights.length; i += 1) {
    if (weights[i] > 0) {
      lastPositiveIdx = i;
    }
  }
  if (lastPositiveIdx < 0) {
    return lines.map(() => 0);
  }

  const allocated = new Array<number>(lines.length).fill(0);
  let allocatedSoFar = 0;
  for (let i = 0; i < lines.length; i += 1) {
    if (weights[i] <= 0) continue;
    if (i === lastPositiveIdx) {
      allocated[i] = Math.max(0, Math.round((totalShip - allocatedSoFar) * 100) / 100);
    } else {
      const remaining = Math.max(0, totalShip - allocatedSoFar);
      const share = Math.min(remaining, Math.round((totalShip * weights[i]) / totalWeight));
      allocated[i] = share;
      allocatedSoFar += share;
    }
  }

  return allocated;
}

function formatFormulaLabel(version: CostFormulaVersion): string {
  const code = version.formula?.code;
  const verNo = version.version_no ?? 1;
  return code
    ? `${code} (phiên bản v${verNo}, #${version.id})`
    : `phiên bản v${verNo} (#${version.id})`;
}

/**
 * Evaluates an active cost formula version for a single item and throws a Vietnamese
 * BadRequestException naming the item code and formula version on any calculation error.
 */
export function evaluateVersionForItem(params: {
  version: CostFormulaVersion;
  scope: CostFormulaScope;
  itemCode: string;
  vars: Record<string, number>;
  rawStockBefore: number;
  unitCost?: number;
  vatMode?: CostFormulaVatMode;
  preVatUnitPrice?: number;
}): EvaluatedItemCostResult {
  const { version, scope, itemCode, vars, rawStockBefore } = params;
  const formulaLabel = formatFormulaLabel(version);

  let costAfter: number;
  let warnings: string[];
  try {
    const detailed = evaluateFormulaDetailed(version.ast_json, vars, {
      context: scope,
      rounding_mode: version.rounding_mode,
      zero_div_policy: version.zero_div_policy,
    });
    costAfter = detailed.value;
    warnings = detailed.warnings;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new BadRequestException(
      `Không thể tính giá vốn cho mã hàng ${itemCode} theo công thức ${formulaLabel}: ${reason}`,
    );
  }

  if (typeof costAfter !== 'number' || !Number.isFinite(costAfter) || costAfter < 0) {
    throw new BadRequestException(
      `Không thể tính giá vốn cho mã hàng ${itemCode} theo công thức ${formulaLabel}: kết quả giá vốn không hợp lệ (${costAfter}).`,
    );
  }

  const costBefore = Number(vars.current_cost ?? 0);
  const unitCost =
    params.unitCost !== undefined && Number.isFinite(params.unitCost)
      ? Math.round(params.unitCost * 10000) / 10000
      : costAfter;

  const snapshot: Record<string, unknown> = {
    ...vars,
    ...(rawStockBefore < 0 ? { stock_before_raw: rawStockBefore } : {}),
    ...(params.vatMode ? {
      vat_mode: params.vatMode,
      unit_cost_vat_basis: params.vatMode,
      unit_price_pre_vat: params.preVatUnitPrice,
      unit_price_ast: vars.unit_price,
    } : {}),
    ...(warnings.length ? { fallback_reason: warnings.join(' ') } : {}),
  };

  return {
    costBefore,
    costAfter,
    unitCost,
    formulaVersionId: version.id,
    snapshot,
  };
}

/**
 * Persists calculated cost audit fields onto the StockHistory record created for the import.
 */
export async function recordCostOnStockHistory(
  historyRepo: Pick<Repository<StockHistory>, 'save'>,
  history: StockHistory | null | undefined,
  result: EvaluatedItemCostResult,
): Promise<void> {
  if (!history || typeof historyRepo?.save !== 'function') {
    return;
  }
  history.unit_cost = result.unitCost;
  history.cost_before = result.costBefore;
  history.cost_after = result.costAfter;
  history.formula_version_id = result.formulaVersionId;
  history.cost_inputs_snapshot = result.snapshot;
  await historyRepo.save(history);
}
