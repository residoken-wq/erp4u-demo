export interface HierarchyProductInput {
  id: number;
  sku?: string | null;
  name?: string | null;
  category_id?: number | null;
  product_type?: string | null;
  attributes?: Record<string, any> | null;
  is_active?: boolean;
}

export interface ProductHierarchyNode<T extends HierarchyProductInput = HierarchyProductInput> {
  product: T;
  level: number;
  parent: T | null;
  children: T[];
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

  const hierarchyMap = new Map<number, ProductHierarchyNode<T>>();
  const skuToNodeMap = new Map<string, ProductHierarchyNode<T>>();
  for (const product of products) {
    if (!isHierarchyCandidate(product)) continue;
    const node: ProductHierarchyNode<T> = {
      product, level: -1, parent: null, children: [], childCount: 0, totalDescendantCount: 0,
    };
    hierarchyMap.set(Number(product.id), node);
    skuToNodeMap.set(product.sku!, node);
  }

  for (const node of hierarchyMap.values()) {
    const { sku, product_type } = node.product;
    let parent = product_type && product_type !== sku ? skuToNodeMap.get(product_type) : undefined;
    for (let i = sku.lastIndexOf('_'); !parent && i > 0; i = sku.lastIndexOf('_', i - 1)) {
      parent = skuToNodeMap.get(sku.slice(0, i));
    }
    if (parent) {
      node.parent = parent.product;
      parent.children.push(node.product);
      parent.childCount++;
    }
  }

  // Unwind each parent path once. As on the FE, revisiting the current path
  // starts at level zero, so no member of a cycle becomes a root.
  const parentOf = (node: ProductHierarchyNode<T>) =>
    node.parent ? hierarchyMap.get(Number(node.parent.id)) : undefined;
  const pending = new Map<ProductHierarchyNode<T>, number>();
  const leaves: ProductHierarchyNode<T>[] = [];
  for (const node of hierarchyMap.values()) {
    if (node.childCount) pending.set(node, node.childCount);
    else leaves.push(node);
    if (node.level >= 0) continue;
    const path: ProductHierarchyNode<T>[] = [];
    let current = node;
    while (current && current.level === -1) {
      current.level = -2;
      path.push(current);
      current = parentOf(current);
    }
    let level = current ? Math.max(0, current.level) : -1;
    while (path.length) path.pop()!.level = ++level;
  }

  while (leaves.length) {
    const child = leaves.pop()!;
    const parent = parentOf(child);
    if (!parent) continue;
    parent.totalDescendantCount += 1 + child.totalDescendantCount;
    const remaining = pending.get(parent)! - 1;
    if (remaining) pending.set(parent, remaining);
    else {
      pending.delete(parent);
      leaves.push(parent);
    }
  }

  // Only cycles remain. Each member reaches the whole component except itself.
  for (const start of pending.keys()) {
    const cycle: ProductHierarchyNode<T>[] = [];
    let size = 0;
    let current = start;
    do {
      pending.delete(current);
      cycle.push(current);
      size += 1 + current.totalDescendantCount;
      current = parentOf(current)!;
    } while (current !== start);
    for (const member of cycle) member.totalDescendantCount = size - 1;
  }

  const rootProducts = Array.from(hierarchyMap.values())
    .filter(node => node.level === 0 && node.childCount > 0)
    .map(node => ({
      ...node.product,
      hierarchyLevel: node.level,
      childCount: node.childCount,
      totalDescendantCount: node.totalDescendantCount,
    }))
    .sort((a, b) => a.sku.localeCompare(b.sku));

  return { rootProducts, hierarchyMap, skuToNodeMap };
}

// Reverse pushes preserve FE preorder without materializing every subtree.
export function* iterateDescendants<T extends HierarchyProductInput>(
  hierarchy: ProductHierarchyResult<T>, id: number,
): Generator<T> {
  const root = hierarchy.hierarchyMap.get(id);
  if (!root) return;
  const visited = new Set([id]);
  const stack = [...root.children].reverse();
  while (stack.length) {
    const product = stack.pop()!;
    const childId = Number(product.id);
    if (visited.has(childId)) continue;
    visited.add(childId);
    yield product;
    const children = hierarchy.hierarchyMap.get(childId)!.children;
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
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
  descendants: Iterable<Pick<HierarchyProductInput, 'name' | 'sku' | 'attributes'>>,
  searchText: string,
  options?: { stripCostFromAttributes?: boolean },
): boolean {
  if (!searchText || !searchText.trim()) return true;
  const lower = searchText.trim().toLowerCase();

  if (matchesProductSearchText(rootProduct, lower)) {
    return true;
  }

  if (descendants) {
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
