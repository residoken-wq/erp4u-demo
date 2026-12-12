import {
  CostFormulaAstNode,
  CostFormulaScope,
  CostFormulaTemplate,
  CostFormulaVariableDefinition,
} from './cost-formula.types';

export const COST_FORMULA_SCOPES: readonly CostFormulaScope[] = [
  'MATERIAL_PURCHASE',
  'PRODUCT_OUTSOURCING',
  'PRODUCT_PRODUCTION',
] as const;

export const COST_FORMULA_VARIABLES: readonly CostFormulaVariableDefinition[] = [
  {
    code: 'unit_price',
    label: 'Đơn giá nhập lần này',
    source: 'PurchaseOrderItem.unit_price / GoodsReceiptItem.return_snapshot.unit_price',
    unit: 'đ / ĐVT',
    scopes: ['MATERIAL_PURCHASE', 'PRODUCT_OUTSOURCING'],
    availability: 'DIRECT',
  },
  {
    code: 'receipt_qty',
    label: 'Số lượng nhập lần này',
    source: 'GoodsReceiptItem.quantity / ProductionService.finishProduction (finalReceivedQty)',
    unit: 'ĐVT kho',
    scopes: ['MATERIAL_PURCHASE', 'PRODUCT_OUTSOURCING', 'PRODUCT_PRODUCTION'],
    availability: 'DIRECT',
  },
  {
    code: 'stock_before',
    label: 'Tồn kho trước nhập',
    source: 'Tổng InventoryStock.quantity (loại trừ KHO_MAU, KHO_LOI) trước adjustStock',
    unit: 'ĐVT kho',
    scopes: ['MATERIAL_PURCHASE', 'PRODUCT_OUTSOURCING', 'PRODUCT_PRODUCTION'],
    availability: 'DIRECT',
  },
  {
    code: 'current_cost',
    label: 'Giá vốn hiện tại',
    source: 'Material.cost_price (fallback cost_per_unit) / Product.cost_price',
    unit: 'đ / ĐVT',
    scopes: ['MATERIAL_PURCHASE', 'PRODUCT_OUTSOURCING', 'PRODUCT_PRODUCTION'],
    availability: 'DIRECT',
  },
  {
    code: 'shipping_fee_total',
    label: 'Tổng phí vận chuyển phiếu nhập',
    source: 'GoodsReceipt.shipping_fee',
    unit: 'đ',
    scopes: ['MATERIAL_PURCHASE', 'PRODUCT_OUTSOURCING'],
    availability: 'DIRECT',
  },
  {
    code: 'shipping_fee_allocated',
    label: 'Phí vận chuyển phân bổ cho dòng hàng',
    source: 'Phân bổ từ GoodsReceipt.shipping_fee xuống từng GoodsReceiptItem',
    unit: 'đ',
    scopes: ['MATERIAL_PURCHASE', 'PRODUCT_OUTSOURCING'],
    availability: 'ALLOCATED',
  },
  {
    code: 'vat_rate',
    label: 'Thuế suất VAT đầu vào',
    source: 'PurchaseOrder.vat_rate / return_snapshot.vat_rate',
    unit: '%',
    scopes: ['MATERIAL_PURCHASE', 'PRODUCT_OUTSOURCING'],
    availability: 'DIRECT',
  },
  {
    code: 'conversion_factor',
    label: 'Hệ số quy đổi ĐVT mua → ĐVT kho',
    source: 'Material.conversion_factor (mặc định 1)',
    unit: 'Hệ số',
    scopes: ['MATERIAL_PURCHASE', 'PRODUCT_OUTSOURCING'],
    availability: 'DIRECT',
  },
  {
    code: 'preferred_supplier_price',
    label: 'Giá NCC ưu tiên',
    source: 'SupplierMaterial.price (is_preferred = true)',
    unit: 'đ / ĐVT',
    scopes: ['MATERIAL_PURCHASE'],
    availability: 'DIRECT',
  },
  {
    code: 'bom_cost',
    label: 'Chi phí NVL theo BOM',
    source: 'ProductsService.calculateCostPrice: SUM(BOM.quantity * (1 + waste_percent/100) * Material.cost_price)',
    unit: 'đ / SP',
    scopes: ['PRODUCT_OUTSOURCING', 'PRODUCT_PRODUCTION'],
    availability: 'DIRECT',
  },
  {
    code: 'routing_cost',
    label: 'Chi phí gia công (công đoạn bắt buộc)',
    source: 'ProductsService.calculateCostPrice: SUM(ProductRouting.cost, is_required = true)',
    unit: 'đ / SP',
    scopes: ['PRODUCT_OUTSOURCING', 'PRODUCT_PRODUCTION'],
    availability: 'DIRECT',
  },
  {
    code: 'logistics_cost',
    label: 'Chi phí logistics & khác',
    source: 'ProductsService.calculateCostPrice: SUM(ProductLogistics.cost)',
    unit: 'đ / SP',
    scopes: ['PRODUCT_OUTSOURCING', 'PRODUCT_PRODUCTION'],
    availability: 'DIRECT',
  },
  {
    code: 'btp_cost',
    label: 'Chi phí bán thành phẩm',
    source: 'ProductsService.calculateCostPrice: SUM(ProductComponent.quantity * child.cost_price)',
    unit: 'đ / SP',
    scopes: ['PRODUCT_OUTSOURCING', 'PRODUCT_PRODUCTION'],
    availability: 'DIRECT',
  },
] as const;

const VARIABLE_MAP = new Map<string, CostFormulaVariableDefinition>(
  COST_FORMULA_VARIABLES.map((item) => [item.code, item]),
);

export function getVariablesForScope(
  scope: CostFormulaScope,
): CostFormulaVariableDefinition[] {
  return COST_FORMULA_VARIABLES.filter((v) => v.scopes.includes(scope));
}

export function getVariableDefinition(
  code: string,
): CostFormulaVariableDefinition | undefined {
  return VARIABLE_MAP.get(code);
}

const lit = (value: number): CostFormulaAstNode => ({ type: 'literal', value });
const varNode = (code: string): CostFormulaAstNode => ({ type: 'var', code });
const add = (left: CostFormulaAstNode, right: CostFormulaAstNode): CostFormulaAstNode => ({
  type: 'binary',
  op: '+',
  left,
  right,
});
const mul = (left: CostFormulaAstNode, right: CostFormulaAstNode): CostFormulaAstNode => ({
  type: 'binary',
  op: '*',
  left,
  right,
});
const div = (left: CostFormulaAstNode, right: CostFormulaAstNode): CostFormulaAstNode => ({
  type: 'binary',
  op: '/',
  left,
  right,
});
const fn = (
  name: 'min' | 'max' | 'round' | 'abs',
  ...args: CostFormulaAstNode[]
): CostFormulaAstNode => ({
  type: 'call',
  fn: name,
  args,
});

const safeNonNegativeStock = fn('max', varNode('stock_before'), lit(0));
const wacDenominator = fn('max', add(safeNonNegativeStock, varNode('receipt_qty')), lit(1));
const convertedUnitPrice = div(varNode('unit_price'), varNode('conversion_factor'));

export const COST_FORMULA_TEMPLATES: readonly CostFormulaTemplate[] = [
  {
    code: 'WAC_EXCL_VAT',
    name: 'Bình quân gia quyền (WAC - chưa VAT)',
    description:
      'Tính giá vốn bình quân gia quyền theo tồn kho không âm và cộng phí vận chuyển phân bổ (chưa bao gồm VAT).',
    scope: 'MATERIAL_PURCHASE',
    ast: fn(
      'round',
      div(
        add(
          add(
            mul(safeNonNegativeStock, varNode('current_cost')),
            mul(varNode('receipt_qty'), convertedUnitPrice),
          ),
          varNode('shipping_fee_allocated'),
        ),
        wacDenominator,
      ),
    ),
  },
  {
    code: 'WAC_INCL_VAT',
    name: 'Bình quân gia quyền (WAC - gồm VAT)',
    description:
      'Tính giá vốn bình quân gia quyền đã cộng thuế VAT đầu vào và phí vận chuyển phân bổ (phù hợp DN không khấu trừ VAT).',
    scope: 'MATERIAL_PURCHASE',
    ast: fn(
      'round',
      div(
        add(
          add(
            mul(safeNonNegativeStock, varNode('current_cost')),
            mul(
              mul(varNode('receipt_qty'), convertedUnitPrice),
              add(lit(1), div(varNode('vat_rate'), lit(100))),
            ),
          ),
          varNode('shipping_fee_allocated'),
        ),
        wacDenominator,
      ),
    ),
  },
  {
    code: 'LAST_PURCHASE_PRICE',
    name: 'Giá nhập cuối (Last Purchase Price)',
    description:
      'Giá vốn bằng đơn giá lần nhập gần nhất (đã quy đổi ĐVT) cộng phí vận chuyển phân bổ trên mỗi đơn vị.',
    scope: 'MATERIAL_PURCHASE',
    ast: fn(
      'round',
      add(
        convertedUnitPrice,
        div(
          varNode('shipping_fee_allocated'),
          fn('max', varNode('receipt_qty'), lit(1)),
        ),
      ),
    ),
  },
  {
    code: 'STANDARD_BOM_COST',
    name: 'Giá thành định mức (BOM + Gia công + Logistics)',
    description:
      'Tổng chi phí NVL theo BOM, công đoạn gia công bắt buộc, chi phí logistics và bán thành phẩm.',
    scope: 'PRODUCT_PRODUCTION',
    ast: fn(
      'round',
      add(
        add(add(varNode('bom_cost'), varNode('routing_cost')), varNode('logistics_cost')),
        varNode('btp_cost'),
      ),
    ),
  },
] as const;

export function getTemplateByCode(code: string): CostFormulaTemplate | undefined {
  return COST_FORMULA_TEMPLATES.find((t) => t.code === code);
}
