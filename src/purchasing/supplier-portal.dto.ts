/** Whitelisted category_link fields safe for public supplier portal responses. */
export function toSupplierPortalCategoryLink(category: any) {
  if (!category || typeof category !== 'object') return category;
  const dto: Record<string, any> = {};
  if (category.id !== undefined) dto.id = category.id;
  if (category.code !== undefined) dto.code = category.code;
  if (category.name !== undefined) dto.name = category.name;
  if (category.outsourcing_category_name !== undefined) {
    dto.outsourcing_category_name = category.outsourcing_category_name;
  }
  if (category.size !== undefined) dto.size = category.size;
  return dto;
}

/** Whitelists Product fields needed by the supplier portal UI and PO print templates. */
export function toSupplierPortalProduct(p: any) {
  if (!p || typeof p !== 'object') return p;
  const dto: Record<string, any> = {};
  if (p.id !== undefined) dto.id = p.id;
  if (p.name !== undefined) dto.name = p.name;
  if (p.sku !== undefined) dto.sku = p.sku;
  if (p.unit !== undefined) dto.unit = p.unit;
  if (p.image_url !== undefined) dto.image_url = p.image_url;
  if (p.attributes !== undefined) dto.attributes = p.attributes;
  if (p.variant_attributes !== undefined) dto.variant_attributes = p.variant_attributes;
  if (p.category_link !== undefined) {
    dto.category_link = toSupplierPortalCategoryLink(p.category_link);
  }
  if (p.processing_description !== undefined) {
    dto.processing_description = p.processing_description;
  }
  return dto;
}

/** Whitelists Material fields needed by the supplier portal UI and PO print templates. */
export function toSupplierPortalMaterial(m: any) {
  if (!m || typeof m !== 'object') return m;
  const dto: Record<string, any> = {};
  if (m.id !== undefined) dto.id = m.id;
  if (m.name !== undefined) dto.name = m.name;
  const sku = m.sku !== undefined ? m.sku : m.code;
  if (sku !== undefined) dto.sku = sku;
  if (m.unit !== undefined) dto.unit = m.unit;
  if (m.image_url !== undefined) dto.image_url = m.image_url;
  return dto;
}

/** Sanitizes nested product and material entities on a supplier portal PO item. */
export function toSupplierPortalPoItem(item: any) {
  if (!item || typeof item !== 'object') return item;
  return {
    ...item,
    ...(item.product !== undefined ? { product: toSupplierPortalProduct(item.product) } : {}),
    ...(item.material !== undefined ? { material: toSupplierPortalMaterial(item.material) } : {}),
  };
}

/** Sanitizes items (and any nested child_pos items) on a supplier portal PO. */
export function toSupplierPortalPo(po: any) {
  if (!po || typeof po !== 'object') return po;
  return {
    ...po,
    ...(Array.isArray(po.items) ? { items: po.items.map(toSupplierPortalPoItem) } : {}),
    ...(Array.isArray(po.child_pos)
      ? { child_pos: po.child_pos.map((child: any) => toSupplierPortalPo(child)) }
      : {}),
  };
}

const PORTAL_OUTSOURCING_MATERIAL_KEYS = [
  'id',
  'key',
  'type',
  'material_id',
  'product_id',
  'code',
  'sku',
  'name',
  'description',
  'unit',
  'quantity',
  'used_quantity',
  'delivered_quantity',
  'pxks',
  'reserved_for_plan',
  'material_category',
  'mixed_in_btp',
  'used_in_btp_names',
  'from_po_id',
  'from_po_code',
  'from_stage',
  'formula_desc',
] as const;

/** Whitelists outsourcing material fields for the public supplier portal endpoint. */
export function toSupplierPortalOutsourcingMaterial(item: any) {
  if (!item || typeof item !== 'object') return item;
  const dto: Record<string, any> = {};
  for (const key of PORTAL_OUTSOURCING_MATERIAL_KEYS) {
    if (item[key] !== undefined) {
      dto[key] = item[key];
    }
  }
  const sku = item.sku !== undefined ? item.sku : item.code;
  if (sku !== undefined) dto.sku = sku;
  if (item.product !== undefined) {
    dto.product = toSupplierPortalProduct(item.product);
  }
  if (item.material !== undefined) {
    dto.material = toSupplierPortalMaterial(item.material);
  }
  return dto;
}
