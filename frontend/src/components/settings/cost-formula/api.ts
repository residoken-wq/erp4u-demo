import api from '../../../utils/api';
import type {
  CategoryOption,
  CostFormulaAstNode,
  CostFormulaDefinitionItem,
  CostFormulaHistoryResponse,
  CostFormulaPreviewResult,
  CostFormulaScope,
  CostFormulaTemplatesResponse,
  CostFormulaValidationError,
  CostFormulaVersionItem,
  RoundingMode,
  ZeroDivisionPolicy,
} from './types';

const COST_FORMULA_VAT_MODE = 'COST_FORMULA_VAT_MODE';
export type CostFormulaVatMode = 'EXCLUDE' | 'INCLUDE';

export async function fetchCostFormulaVatMode(): Promise<CostFormulaVatMode> {
  const { data } = await api.get(`/system/config/${COST_FORMULA_VAT_MODE}`);
  return data?.value === 'INCLUDE' ? 'INCLUDE' : 'EXCLUDE';
}

export async function saveCostFormulaVatMode(mode: CostFormulaVatMode): Promise<void> {
  await api.post('/system/config', {
    key: COST_FORMULA_VAT_MODE,
    value: mode,
    description: 'Tính VAT vào đơn giá nhập dùng trong công thức giá vốn',
  });
}

export interface CreateCostFormulaDraftPayload {
  code: string;
  name: string;
  target_scope: CostFormulaScope;
  category_id?: number | null;
  ast_json: CostFormulaAstNode;
  rounding_mode?: RoundingMode;
  zero_div_policy?: ZeroDivisionPolicy;
  is_active?: boolean;
}

export interface CreateDraftVersionPayload {
  ast_json: CostFormulaAstNode;
  rounding_mode?: RoundingMode;
  zero_div_policy?: ZeroDivisionPolicy;
}

export interface UpdateCostFormulaDraftPayload {
  name?: string;
  category_id?: number | null;
  is_active?: boolean;
  version_id?: number;
  ast_json?: CostFormulaAstNode;
  rounding_mode?: RoundingMode;
  zero_div_policy?: ZeroDivisionPolicy;
}

export interface ActivateCostFormulaPayload {
  version_id?: number;
  effective_from?: string;
}

export interface PreviewCostFormulaPayload {
  target_scope: CostFormulaScope;
  ast_json: CostFormulaAstNode;
  variables: Record<string, number>;
  rounding_mode?: RoundingMode;
  zero_div_policy?: ZeroDivisionPolicy;
}

export interface CostFormulaMutationResponse {
  definition: CostFormulaDefinitionItem;
  version: CostFormulaVersionItem | null;
  validation?: {
    valid: boolean;
    errors: CostFormulaValidationError[];
    warnings: string[];
  } | null;
}

export interface ActivateCostFormulaResponse {
  definition: CostFormulaDefinitionItem;
  activated_version: CostFormulaVersionItem;
  archived_version_ids: number[];
}

export async function fetchCostFormulaTemplates(
  scope?: CostFormulaScope,
): Promise<CostFormulaTemplatesResponse> {
  const res = await api.get('/settings/cost-formulas/templates', {
    params: scope ? { scope } : undefined,
  });
  return res.data;
}

export async function fetchCostFormulas(params?: {
  target_scope?: CostFormulaScope;
  category_id?: number;
  is_active?: boolean;
}): Promise<CostFormulaDefinitionItem[]> {
  const query: Record<string, string | number> = {};
  if (params?.target_scope) query.target_scope = params.target_scope;
  if (params?.category_id !== undefined) query.category_id = params.category_id;
  if (params?.is_active !== undefined) query.is_active = String(params.is_active);

  const res = await api.get('/settings/cost-formulas', {
    params: Object.keys(query).length > 0 ? query : undefined,
  });
  return Array.isArray(res.data) ? res.data : [];
}

export async function fetchCostFormulaDetail(
  id: number,
): Promise<CostFormulaDefinitionItem> {
  const res = await api.get(`/settings/cost-formulas/${id}`);
  return res.data;
}

export async function fetchCostFormulaHistory(
  id: number,
): Promise<CostFormulaHistoryResponse> {
  const res = await api.get(`/settings/cost-formulas/${id}/history`);
  return res.data;
}

export async function createCostFormulaDraft(
  payload: CreateCostFormulaDraftPayload,
): Promise<CostFormulaMutationResponse> {
  const res = await api.post('/settings/cost-formulas', payload);
  return res.data;
}

export async function createCostFormulaDraftVersion(
  formulaId: number,
  payload: CreateDraftVersionPayload,
): Promise<CostFormulaMutationResponse> {
  const res = await api.post(`/settings/cost-formulas/${formulaId}/drafts`, payload);
  return res.data;
}

export async function updateCostFormulaDraft(
  formulaId: number,
  payload: UpdateCostFormulaDraftPayload,
  versionId?: number,
): Promise<CostFormulaMutationResponse> {
  if (versionId !== undefined) {
    const res = await api.patch(
      `/settings/cost-formulas/${formulaId}/versions/${versionId}`,
      payload,
    );
    return res.data;
  }
  const res = await api.patch(`/settings/cost-formulas/${formulaId}`, payload);
  return res.data;
}

export async function activateCostFormula(
  formulaId: number,
  payload: ActivateCostFormulaPayload,
): Promise<ActivateCostFormulaResponse> {
  const res = await api.post(`/settings/cost-formulas/${formulaId}/activate`, payload);
  return res.data;
}

export async function previewCostFormula(
  payload: PreviewCostFormulaPayload,
): Promise<CostFormulaPreviewResult> {
  const res = await api.post('/settings/cost-formulas/preview', payload);
  return res.data;
}

export async function fetchCategoriesLookup(): Promise<CategoryOption[]> {
  const res = await api.get('/lookups/categories', { params: { limit: 50 } });
  return Array.isArray(res.data) ? res.data : [];
}
