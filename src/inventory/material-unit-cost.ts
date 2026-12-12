export function resolveMaterialUnitCost(material: {
  cost_price?: number | string | null;
  cost_per_unit?: number | string | null;
}): number {
  return Number(material.cost_price) || Number(material.cost_per_unit) || 0;
}
