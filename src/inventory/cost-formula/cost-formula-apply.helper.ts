import { BadRequestException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { InventoryStock } from '../inventory-stock.entity';
import { StockHistory } from '../stock-history.entity';
import { evaluateFormulaDetailed } from './cost-formula.evaluator';
import { CostFormulaScope } from './cost-formula.types';
import { CostFormulaVersion } from './entities/cost-formula-version.entity';

export interface EvaluatedItemCostResult {
  costBefore: number;
  costAfter: number;
  unitCost: number;
  formulaVersionId: number;
  snapshot: Record<string, unknown>;
}

/**
 * Computes total good-warehouse stock before import (excluding KHO_MAU and KHO_LOI),
 * clamping negative stock to 0 for cost formula inputs while preserving the raw value.
 */
export async function computeGoodStockBefore(
  stockRepo: Pick<Repository<InventoryStock>, 'find'>,
  itemType: 'PRODUCT' | 'MATERIAL',
  itemId: number,
): Promise<{ rawStockBefore: number; stockBefore: number }> {
  const allStocks = await stockRepo.find({
    where: { item_type: itemType, item_id: itemId },
  });
  const rawStockBefore = (allStocks || [])
    .filter((s) => s.warehouse_code !== 'KHO_MAU' && s.warehouse_code !== 'KHO_LOI')
    .reduce((sum, s) => sum + Number(s.quantity || 0), 0);
  return {
    rawStockBefore,
    stockBefore: Math.max(0, rawStockBefore),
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
}): EvaluatedItemCostResult {
  const { version, scope, itemCode, vars, rawStockBefore } = params;
  const formulaLabel = formatFormulaLabel(version);

  let costAfter: number;
  try {
    const detailed = evaluateFormulaDetailed(version.ast_json, vars, {
      context: scope,
      rounding_mode: version.rounding_mode,
      zero_div_policy: version.zero_div_policy,
    });
    costAfter = detailed.value;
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
