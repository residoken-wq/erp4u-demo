import { EntityManager, In } from 'typeorm';
import { ProductionBomLine, productionMaterialQuantity } from '../utils/production-bom';
import { CostPart, costPart, Price, price } from './snapshot';

type Material = { id: number; cost_price: Price; cost_per_unit: Price };
type Charge = { id: number; product_id: number; cost: Price; is_required?: boolean };
type Component = {
  parent_product: { id: number };
  child_product: { id: number; cost_price: Price; product_type: string };
  quantity: number;
  include_in_cost: boolean;
};

// Same sources and inclusion rules as ProductsService.getCostBreakdowns, retaining missing prices.
// When supplied, the order BOM (including an empty one) supersedes the current product BOM.
export async function loadParts(manager: EntityManager, ids: number[], orderBom?: ProductionBomLine[]) {
  const result = new Map<number, CostPart[]>(ids.map(id => [id, []]));
  if (!ids.length) return result;
  const filter = { product_id: In(ids) };
  const addMaterial = (id: number, bom: Omit<ProductionBomLine, 'material'>, material?: Material) => {
    const unit = price(material?.cost_price) ?? price(material?.cost_per_unit);
    result.get(id)!.push(costPart('MATERIAL', bom.material_id, productionMaterialQuantity(1, bom), unit));
  };
  if (orderBom) {
    const materialIds = [...new Set(orderBom.map(b => b.material_id))];
    const rows = materialIds.length ? await manager.getRepository<Material>('Material')
      .find({ where: { id: In(materialIds) } }) : [];
    const byId = new Map(rows.map(m => [m.id, m]));
    for (const bom of orderBom) addMaterial(ids[0], bom, byId.get(bom.material_id));
  } else {
    type Bom = Omit<ProductionBomLine, 'material'> & { product_id: number; material: Material };
    const rows = await manager.getRepository<Bom>('BOM').find({ where: filter, relations: ['material'] });
    for (const row of rows) addMaterial(row.product_id, row, row.material);
  }

  const routings = await manager.getRepository<Charge>('ProductRouting')
    .find({ where: { ...filter, is_required: true } });
  for (const r of routings) result.get(r.product_id)!.push(costPart('ROUTING', r.id, 1, r.cost));
  const logistics = await manager.getRepository<Charge>('ProductLogistics').find({ where: filter });
  for (const l of logistics) result.get(l.product_id)!.push(costPart('LOGISTICS', l.id, 1, l.cost));
  const components = await manager.getRepository<Component>('ProductComponent').find({
    where: { parent_product: { id: In(ids) } }, relations: ['parent_product', 'child_product'],
  });
  for (const c of components) {
    const child = c.child_product;
    if (child?.product_type === 'SEMI_FINISHED' && !c.include_in_cost) continue;
    result.get(c.parent_product.id)!.push(costPart('COMPONENT', child?.id ?? null, Number(c.quantity), child?.cost_price));
  }
  return result;
}
