export type Price = number | string | null | undefined;

export interface CostPart {
  type: 'STOCK' | 'MATERIAL' | 'ROUTING' | 'COMPONENT' | 'LOGISTICS' | 'PRODUCTION';
  ref_id: number | null;
  quantity: number;
  unit_price: number | null;
  amount: number | null;
  estimated: boolean;
}

export interface CostSnapshot {
  version: 3;
  captured_at: string;
  captured_on: 'POS' | 'SO_CONFIRMATION' | 'SO_UPDATE' | 'ORDER_BOM_SNAPSHOT';
  price_source: 'PRODUCT_COST_PRICE' | 'PRODUCT_COST_BREAKDOWN' | 'ORDER_BOM_AND_CURRENT_PRICES';
  product_id: number | null;
  booked_quantity: number;
  production_quantity: number;
  components: CostPart[];
  plan?: { pfo_id: number; updated_at: string | null } | null;
}

// Legacy completion snapshots only describe material standards, not a full planned breakdown.
interface LegacyCost {
  version: 2;
  captured_at: string;
  standard_unit_cost: number | null;
  standard_material_unit_cost?: number | null;
}

export function readCostSnapshot(value: unknown): LegacyCost | CostSnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const snapshot = value as LegacyCost | CostSnapshot;
  if (snapshot.version === 2) return snapshot;
  return snapshot.version === 3 && Array.isArray(snapshot.components) ? snapshot : null;
}

export function price(value: Price): number | null {
  if (value == null || (typeof value === 'string' && !value.trim())) return null;
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

export function costPart(type: CostPart['type'], ref_id: number | null, quantity: number, value: Price): CostPart {
  const unit_price = price(value);
  return { type, ref_id, quantity, unit_price, estimated: unit_price == null,
    amount: unit_price == null ? null : quantity * unit_price };
}

// Input parts are per finished unit. Copy each line so repeated SKUs never share mutable values.
export function snapshot(source: CostSnapshot['captured_on'], at: Date, productId: number | null,
  quantity: number, booked: number, stockPrice: Price, parts: CostPart[]): CostSnapshot {
  const production = Math.max(0, quantity - booked);
  const components: CostPart[] = [];
  if (booked > 0) components.push(costPart('STOCK', productId, booked, stockPrice));
  if (production > 0) {
    if (!parts.length) components.push(costPart('PRODUCTION', productId, production, null));
    for (const part of parts) {
      components.push(costPart(part.type, part.ref_id, production * part.quantity, part.unit_price));
    }
  }
  const price_source = source === 'ORDER_BOM_SNAPSHOT' ? 'ORDER_BOM_AND_CURRENT_PRICES'
    : production > 0 ? 'PRODUCT_COST_BREAKDOWN' : 'PRODUCT_COST_PRICE';
  return { version: 3, captured_at: at.toISOString(), captured_on: source, price_source, product_id: productId,
    booked_quantity: booked, production_quantity: production, components };
}
