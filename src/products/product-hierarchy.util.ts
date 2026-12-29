export interface HierarchyProductInput {
  id: number;
  sku?: string | null;
  name?: string | null;
  category_id?: number | null;
  product_type?: string | null;
  attributes?: Record<string, any> | null;
  is_active?: boolean;
}

export interface DescendantHierarchyEntry<T extends HierarchyProductInput = HierarchyProductInput> {
  product: T;
  hierarchyLevel: number;
}

export interface ProductHierarchyNode<T extends HierarchyProductInput = HierarchyProductInput> {
  product: T;
  level: number;
  parent: T | null;
  children: T[];
  descendants: T[];
  descendantEntries: DescendantHierarchyEntry<T>[];
  childCount: number;
  totalDescendantCount: number;
}

export interface ProductHierarchyResult<T extends HierarchyProductInput = HierarchyProductInput> {
  rootProducts: (T & { hierarchyLevel: number; childCount: number; totalDescendantCount: number })[];
  hierarchyMap: Map<number, ProductHierarchyNode<T>>;
  skuToNodeMap: Map<string, ProductHierarchyNode<T>>;
}

const COST_ATTR_KEYS = new Set(['cost_price', 'profit_margin', 'cost_per_unit']);

export function isHierarchyCandidate(product: Pick<HierarchyProductInput, 'sku' | 'product_type'> | null | undefined): boolean {
  if (!product?.sku) return false;
  return product.product_type !== 'COMBO' && product.product_type !== 'SEMI_FINISHED';
}

/**
 * Quy tắc biến thể Tab Quản lý Biến thể (ProductVariantsTab.tsx:19-25):
 * lấy phần SKU trước dấu '_' đầu tiên (hoặc toàn bộ SKU nếu không có '_').
 */
export function getVariantBaseSku(sku?: string | null): string {
  if (!sku) return '';
  return sku.split('_')[0] || sku;
}

/**
 * Dựng cây phả hệ sản phẩm theo đúng quy tắc của frontend/src/utils/productHierarchy.ts:
 * - Loại bỏ dòng thiếu SKU, COMBO và SEMI_FINISHED.
 * - Ưu tiên product_type trỏ đúng SKU ứng viên hợp lệ khác chính nó.
 * - Nếu không, tìm tiền tố SKU dài nhất kèm dấu '_' (<SKU_Cha>_).
 * - Gốc = cấp 0 có ít nhất 1 con trực tiếp, mặc định sắp xếp theo SKU tăng dần.
 */
export function buildProductHierarchy<T extends HierarchyProductInput>(products: T[]): ProductHierarchyResult<T> {
  if (!products || !Array.isArray(products) || products.length === 0) {
    return {
      rootProducts: [],
      hierarchyMap: new Map(),
      skuToNodeMap: new Map(),
    };
  }

  const skuMap = new Map<string, T>();
  const idMap = new Map<number, T>();
  for (const p of products) {
    if (p.sku) skuMap.set(p.sku, p);
    if (p.id) idMap.set(Number(p.id), p);
  }

  const candidates = products.filter(isHierarchyCandidate);
  const sortedBySkuLenDesc = [...candidates].sort((a, b) => (b.sku || '').length - (a.sku || '').length);

  const parentOf = new Map<number, number>();
  for (const p of candidates) {
    const pId = Number(p.id);
    if (p.product_type && skuMap.has(p.product_type) && p.product_type !== p.sku) {
      const parent = skuMap.get(p.product_type)!;
      if (isHierarchyCandidate(parent)) {
        parentOf.set(pId, Number(parent.id));
        continue;
      }
    }

    for (const potentialParent of sortedBySkuLenDesc) {
      const parentId = Number(potentialParent.id);
      if (parentId !== pId && p.sku!.startsWith(`${potentialParent.sku}_`)) {
        parentOf.set(pId, parentId);
        break;
      }
    }
  }

  const childrenOf = new Map<number, number[]>();
  parentOf.forEach((parentId, childId) => {
    const list = childrenOf.get(parentId);
    if (list) list.push(childId);
    else childrenOf.set(parentId, [childId]);
  });

  const levelMap = new Map<number, number>();
  const getLevel = (id: number, visited = new Set<number>()): number => {
    if (levelMap.has(id)) return levelMap.get(id)!;
    if (visited.has(id)) return 0;
    visited.add(id);

    const pId = parentOf.get(id);
    if (!pId) {
      levelMap.set(id, 0);
      return 0;
    }

    const lvl = 1 + getLevel(pId, visited);
    levelMap.set(id, lvl);
    return lvl;
  };

  for (const p of candidates) getLevel(Number(p.id));

  const getDescendants = (id: number, visited = new Set<number>()): DescendantHierarchyEntry<T>[] => {
    if (visited.has(id)) return [];
    visited.add(id);

    const directChildIds = childrenOf.get(id) || [];
    let all: DescendantHierarchyEntry<T>[] = [];
    for (const cid of directChildIds) {
      const childProd = idMap.get(cid);
      if (childProd) {
        all.push({ product: childProd, hierarchyLevel: levelMap.get(cid) || 0 });
        all = all.concat(getDescendants(cid, visited));
      }
    }
    return all;
  };

  const hierarchyMap = new Map<number, ProductHierarchyNode<T>>();
  const skuToNodeMap = new Map<string, ProductHierarchyNode<T>>();

  for (const p of candidates) {
    const pId = Number(p.id);
    const directChildIds = childrenOf.get(pId) || [];
    const directChildren = directChildIds.map((cid) => idMap.get(cid)).filter((x): x is T => Boolean(x));
    const descendantEntries = getDescendants(pId);
    const descendants = descendantEntries.map((entry) => entry.product);
    const parentProd = parentOf.has(pId) ? idMap.get(parentOf.get(pId)!) || null : null;

    const node: ProductHierarchyNode<T> = {
      product: p,
      level: levelMap.get(pId) || 0,
      parent: parentProd,
      children: directChildren,
      descendants,
      descendantEntries,
      childCount: directChildren.length,
      totalDescendantCount: descendants.length,
    };

    hierarchyMap.set(pId, node);
    skuToNodeMap.set(p.sku!, node);
  }

  const rootProducts = candidates
    .filter((p) => {
      const pId = Number(p.id);
      const lvl = levelMap.get(pId) || 0;
      const children = childrenOf.get(pId) || [];
      return lvl === 0 && children.length > 0;
    })
    .map((p) => {
      const node = hierarchyMap.get(Number(p.id))!;
      return {
        ...p,
        hierarchyLevel: node.level,
        childCount: node.childCount,
        totalDescendantCount: node.totalDescendantCount,
      };
    })
    .sort((a, b) => (a.sku || '').localeCompare(b.sku || ''));

  return {
    rootProducts,
    hierarchyMap,
    skuToNodeMap,
  };
}

function collectSafeAttributeValues(attributes: Record<string, any>, stripCost: boolean): string {
  const values = stripCost
    ? Object.entries(attributes)
        .filter(([key]) => !COST_ATTR_KEYS.has(key))
        .map(([, val]) => val)
    : Object.values(attributes);
  return values.join(' ').toLowerCase();
}

export function matchesProductSearchText(
  product: Pick<HierarchyProductInput, 'name' | 'sku' | 'attributes'>,
  lowerTrimmedQuery: string,
  options?: { includeAttributes?: boolean; stripCostFromAttributes?: boolean },
): boolean {
  if ((product.name && product.name.toLowerCase().includes(lowerTrimmedQuery)) ||
      (product.sku && product.sku.toLowerCase().includes(lowerTrimmedQuery))) {
    return true;
  }
  if (options?.includeAttributes && product.attributes && typeof product.attributes === 'object') {
    const attrValues = collectSafeAttributeValues(product.attributes, Boolean(options.stripCostFromAttributes));
    if (attrValues.includes(lowerTrimmedQuery)) return true;
  }
  return false;
}

/**
 * Khớp tìm kiếm trên cây (productHierarchy.ts:169-193):
 * trim + lower q; khớp tên/SKU gốc hoặc tên/SKU/giá trị thuộc tính của mọi hậu duệ.
 */
export function matchesHierarchySearch(
  rootProduct: Pick<HierarchyProductInput, 'name' | 'sku'>,
  descendants: Pick<HierarchyProductInput, 'name' | 'sku' | 'attributes'>[],
  searchText: string,
  options?: { stripCostFromAttributes?: boolean },
): boolean {
  if (!searchText || !searchText.trim()) return true;
  const lower = searchText.trim().toLowerCase();

  if (matchesProductSearchText(rootProduct, lower)) {
    return true;
  }

  if (descendants && Array.isArray(descendants)) {
    for (const child of descendants) {
      if (matchesProductSearchText(child, lower, {
        includeAttributes: true,
        stripCostFromAttributes: options?.stripCostFromAttributes,
      })) {
        return true;
      }
    }
  }

  return false;
}
