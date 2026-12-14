export interface ProductionBomLine {
  material_id: number;
  quantity: number;
  waste_percent: number;
  material?: { code: string; name: string; unit: string };
}

export function productionMaterialQuantity(
  quantity: number | string,
  bom: { quantity: number | string; waste_percent?: number | string | null },
): number {
  return Number(quantity) * Number(bom.quantity || 0) * (1 + Number(bom.waste_percent || 0) / 100);
}
