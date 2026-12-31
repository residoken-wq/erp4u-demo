import { qcRemaining } from '../common/portal-links';
import type { FilesService } from '../files/files.service';

type PortalSigner = Pick<FilesService, 'signPortalSample'>;

function signLayout(url: string, files?: PortalSigner) {
  try {
    return files?.signPortalSample(url).url ?? null;
  } catch {
    return null;
  }
}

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

// Never pass through an object stored under a display field in JSON columns.
function fields(source: any, keys: string[]) {
  const dto: Record<string, any> = {};
  for (const key of keys) {
    const value = source?.[key];
    if (value === null || value instanceof Date || ['string', 'number', 'boolean'].includes(typeof value)) {
      dto[key] = value;
    }
  }
  return dto;
}

function portalItem(item: any, dashboard: boolean, files?: PortalSigner) {
  const dto = fields(item, ['id', 'description', 'quantity', 'unit_price', 'subtotal']);
  if (!dashboard) {
    Object.assign(dto, fields(item, ['actual_quantity', 'actual_subtotal', 'note']));
    if (item.print_design) {
      dto.print_design = fields(item.print_design, ['name', 'type', 'layout_image_url']);
      const layout = dto.print_design.layout_image_url;
      // Ảnh bố cục nằm trong vùng private: trả link ký cho portal NCC.
      if (typeof layout === 'string' && layout.trim().startsWith('/api/files/')) {
        dto.print_design.layout_image_url = signLayout(layout.trim(), files);
      }
    }
  }
  const display = ['name', 'sku', 'unit'];
  if (dashboard) display.push('image_url');
  if (item.material) dto.material = fields(toSupplierPortalMaterial(item.material), display);
  const product = item.product;
  if (product) {
    dto.product = fields(product, [...display, 'processing_description']);
    dto.product.attributes = fields(product.attributes, dashboard
      ? ['size'] : ['size', 'front_color', 'back_color', 'Logo', 'logo']);
    dto.product.variant_attributes = fields(product.variant_attributes, ['size']);
    if (dashboard && product.category_link) {
      dto.product.category_link = fields(product.category_link, ['outsourcing_category_name']);
    }
  }
  return dto;
}

function deliveryInfo(info: any, dashboard: boolean) {
  const dto = dashboard ? {} as Record<string, any> : fields(info, ['completed_at', 'completion_note']);
  if (!dashboard && info.rejection) dto.rejection = fields(info.rejection, ['reason', 'rejected_at']);
  if (Array.isArray(info.progress_updates)) {
    dto.progress_updates = info.progress_updates.map((update: any) => {
      const progress = fields(update, ['timestamp', 'note', 'completed_qty']);
      if (!dashboard && Array.isArray(update?.items)) {
        progress.items = update.items.map((row: any) => fields(row, ['item_id', 'completed_qty']));
      }
      return progress;
    });
  }
  return dto;
}

function portalLines(po: any, dashboard: boolean): any[] {
  if (po.type !== 'POOLED') return Array.isArray(po.items) ? po.items : [];
  const lines = (po.child_pos ?? [])
    .filter((child: any) => child.status !== 'CANCELLED')
    .flatMap((child: any) => child.items ?? []);
  // Keep source IDs for progress and QC on the individual link.
  if (!dashboard) return lines;
  const groups = new Map<string, any>();
  for (const line of lines) {
    const key = JSON.stringify([line.product_id, line.material_id, line.description ?? '', Number(line.unit_price)]);
    const group = groups.get(key);
    if (!group) {
      groups.set(key, { ...line });
    } else {
      group.quantity = (Math.round(Number(group.quantity) * 100) + Math.round(Number(line.quantity) * 100)) / 100;
      group.subtotal = (Math.round(Number(group.subtotal ?? 0) * 100) + Math.round(Number(line.subtotal ?? 0) * 100)) / 100;
    }
  }
  return [...groups.values()];
}

export function toSupplierPortalPo(po: any, dashboard = false, files?: PortalSigner) {
  const dto = fields(po, ['po_code', 'status', 'type', 'created_at', 'expected_delivery_date', 'total_amount']);
  if (dashboard) {
    Object.assign(dto, fields(po, ['id', 'uuid']));
  } else {
    Object.assign(dto, fields(po, ['note']));
    if (po.supplier) dto.supplier = fields(po.supplier, ['name', 'legal_name', 'po_template']);
  }
  dto.qc_remaining = Object.fromEntries(portalLines(po, false).map(item =>
    [item.id, qcRemaining(po.outsourcing_delivery_info, item.id)]));
  dto.items = portalLines(po, dashboard).map(item => portalItem(item, dashboard, files));
  if (po.outsourcing_delivery_info) dto.outsourcing_delivery_info = deliveryInfo(po.outsourcing_delivery_info, dashboard);
  return dto;
}

export function toSupplierPortalDashboard(supplier: any, pos: any[], inspections: unknown[]) {
  return {
    supplier: fields(supplier, ['name', 'code']),
    pos: (pos || []).filter(po => po?.status !== 'DRAFT').map(po => toSupplierPortalPo(po, true)),
    qcLogs: inspections.map(row => fields(row, [
      'id', 'code', 'inspection_date', 'status', 'inspected_quantity', 'total_quantity',
      'passed_quantity', 'defect_quantity',
    ])),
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
