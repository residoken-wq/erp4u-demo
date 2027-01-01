import type { EntityManager } from 'typeorm';

/** Kho không tính vào tồn dùng được: hàng lỗi, thanh lý, hàng mẫu. */
export const LOW_STOCK_EXCLUDED_WAREHOUSES = ['KHO_LOI', 'KHO_THANH_LY', 'KHO_MAU'] as const;

export interface LowStockItem {
  item_type: 'PRODUCT' | 'MATERIAL';
  item_id: number;
  code: string;
  name: string;
  unit: string | null;
  stock: number;
  min_stock: number | null;
  shortage: number;
}

export interface LowStockQuery {
  page: number;
  limit: number;
  search?: string;
}

/**
 * Truy vấn gốc dùng chung cho dashboard (đếm) và GET /inventory/low-stock (liệt kê).
 * Mặt hàng đang dùng, không phải COMBO. Tồn = tổng kho dùng được (chưa có dòng tồn = 0).
 * Thấp khi: (có dòng tồn và tồn <= 0) HOẶC (min_stock có giá trị và tồn <= min_stock).
 * $1 = danh sách kho loại trừ; $2 = mẫu tìm kiếm ILIKE hoặc NULL.
 */
const LOW_STOCK_BASE_SQL = `
WITH items AS (
  SELECT 'PRODUCT'::text AS item_type, p.id AS item_id, p.sku AS code, p.name AS name,
         p.unit AS unit, p.min_stock AS min_stock
    FROM products p
   WHERE p.is_active = true AND p.product_type IS DISTINCT FROM 'COMBO'
  UNION ALL
  SELECT 'MATERIAL'::text, m.id, m.code, m.name, m.unit, m.min_stock
    FROM materials m
   WHERE m.is_active = true
),
stock AS (
  SELECT s.item_type, s.item_id,
         COALESCE(SUM(s.quantity) FILTER (WHERE s.warehouse_code <> ALL($1::text[])), 0) AS usable,
         true AS has_row
    FROM inventory_stocks s
   GROUP BY s.item_type, s.item_id
),
low AS (
  SELECT i.item_type, i.item_id, i.code, i.name, i.unit, i.min_stock,
         COALESCE(st.usable, 0) AS stock,
         GREATEST(COALESCE(i.min_stock, 0) - COALESCE(st.usable, 0), 0) AS shortage
    FROM items i
    LEFT JOIN stock st ON st.item_type = i.item_type AND st.item_id = i.item_id
   WHERE ((st.has_row IS TRUE AND COALESCE(st.usable, 0) <= 0)
          OR (i.min_stock IS NOT NULL AND COALESCE(st.usable, 0) <= i.min_stock))
     AND ($2::text IS NULL OR i.code ILIKE $2 OR i.name ILIKE $2)
)`;

function searchPattern(search?: string): string | null {
  const text = (search ?? '').trim();
  if (!text) return null;
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export async function countLowStockItems(manager: EntityManager, search?: string): Promise<number> {
  const rows = await manager.query(
    `${LOW_STOCK_BASE_SQL} SELECT COUNT(*)::int AS total FROM low`,
    [LOW_STOCK_EXCLUDED_WAREHOUSES as unknown as string[], searchPattern(search)],
  );
  return Number(rows?.[0]?.total) || 0;
}

export async function listLowStockItems(
  manager: EntityManager,
  query: LowStockQuery,
): Promise<{ items: LowStockItem[]; total: number }> {
  const params = [LOW_STOCK_EXCLUDED_WAREHOUSES as unknown as string[], searchPattern(query.search)];
  const total = await countLowStockItems(manager, query.search);
  if (total === 0) return { items: [], total };
  const rows: any[] = await manager.query(
    `${LOW_STOCK_BASE_SQL}
     SELECT item_type, item_id, code, name, unit, stock, min_stock, shortage
       FROM low
      ORDER BY shortage DESC, item_type ASC, item_id ASC
      LIMIT $3 OFFSET $4`,
    [...params, query.limit, (query.page - 1) * query.limit],
  );
  const items = rows.map((r) => ({
    item_type: r.item_type,
    item_id: Number(r.item_id),
    code: r.code,
    name: r.name,
    unit: r.unit ?? null,
    stock: Number(r.stock),
    min_stock: r.min_stock === null || r.min_stock === undefined ? null : Number(r.min_stock),
    shortage: Number(r.shortage),
  }));
  return { items, total };
}
