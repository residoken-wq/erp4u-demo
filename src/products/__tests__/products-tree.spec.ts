import { BadRequestException, NotFoundException } from '@nestjs/common';
import { buildProductHierarchy, getVariantBaseSku, matchesHierarchySearch } from '../product-hierarchy.util';
import { parseProductChildQuery, parseProductPageQuery } from '../products-page.util';
import { ProductsService } from '../products.service';
import { ProductsController } from '../products.controller';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const feProductHierarchy = require('../../../frontend/src/utils/productHierarchy');

describe('Product hierarchy & variants rules (PAGING-PR5)', () => {
  const sampleCatalog = [
    { id: 10, sku: 'AO', name: 'Áo Demo', product_type: 'SINGLE', category_id: 1, is_active: true, cost_price: 100 },
    { id: 11, sku: 'AO_DO', name: 'Áo Demo Đỏ', product_type: 'SINGLE', category_id: 1, is_active: true, attributes: { color: 'Đỏ' }, cost_price: 110 },
    { id: 12, sku: 'AO_DO_L', name: 'Áo Demo Đỏ L', product_type: 'SINGLE', category_id: 2, is_active: true, attributes: { color: 'Đỏ', size: 'XXL' }, cost_price: 120 },
    { id: 13, sku: 'BT-99', name: 'Biến thể đặc biệt', product_type: 'AO_DO', category_id: 1, is_active: true, attributes: { material: 'Lụa Tơ Tằm' }, cost_price: 130 },
    { id: 14, sku: 'AO_COMBO', name: 'Combo Áo Demo', product_type: 'COMBO', category_id: 1, is_active: true, cost_price: 200 },
    { id: 15, sku: 'AO_BTP', name: 'BTP Áo Demo', product_type: 'SEMI_FINISHED', category_id: 1, is_active: true, cost_price: 50 },
    { id: 16, sku: 'QUAN', name: 'Quần Demo', product_type: 'SINGLE', category_id: 2, is_active: true, cost_price: 150 },
    { id: 17, sku: 'QUAN_XANH', name: 'Quần Demo Xanh', product_type: 'SINGLE', category_id: 2, is_active: true, attributes: { color: 'Xanh Navy' }, cost_price: 160 },
    { id: 18, sku: 'SOLO', name: 'Sản phẩm đơn', product_type: 'SINGLE', category_id: 1, is_active: true, cost_price: 90 },
    { id: 19, sku: 'CYC_A', name: 'Vòng A', product_type: 'CYC_B', category_id: 1, is_active: true, cost_price: 10 },
    { id: 20, sku: 'CYC_B', name: 'Vòng B', product_type: 'CYC_A', category_id: 1, is_active: true, cost_price: 10 },
    { id: 21, sku: '', name: 'Thiếu SKU', product_type: 'SINGLE', category_id: 1, is_active: true, cost_price: 10 },
  ];

  it('matches frontend productHierarchy.ts root count, root IDs, counts and descendants exactly', () => {
    const beResult = buildProductHierarchy(sampleCatalog);
    const feResult = feProductHierarchy.buildProductHierarchy(sampleCatalog);

    expect(beResult.rootProducts.length).toBe(feResult.rootProducts.length);
    expect(beResult.rootProducts.map((r) => r.id)).toEqual(feResult.rootProducts.map((r: any) => r.id));

    for (const feRoot of feResult.rootProducts) {
      const beRoot = beResult.rootProducts.find((r) => r.id === feRoot.id)!;
      expect(beRoot.childCount).toBe(feRoot.childCount);
      expect(beRoot.totalDescendantCount).toBe(feRoot.totalDescendantCount);

      const beNode = beResult.hierarchyMap.get(beRoot.id)!;
      const feNode = feResult.hierarchyMap.get(feRoot.id)!;
      expect(beNode.descendants.map((d) => d.id)).toEqual(feNode.descendants.map((d: any) => d.id));
    }

    const aoNode = beResult.hierarchyMap.get(10)!;
    expect(aoNode.descendantEntries.map((e) => ({ id: e.product.id, level: e.hierarchyLevel }))).toEqual([
      { id: 11, level: 1 },
      { id: 12, level: 2 },
      { id: 13, level: 2 },
    ]);
  });

  it('matches descendants by name, sku and attributes in matchesHierarchySearch', () => {
    const beResult = buildProductHierarchy(sampleCatalog);
    const aoRoot = beResult.rootProducts.find((r) => r.id === 10)!;
    const aoDescendants = beResult.hierarchyMap.get(10)!.descendants;

    expect(matchesHierarchySearch(aoRoot, aoDescendants, '  xxl  ')).toBe(true);
    expect(matchesHierarchySearch(aoRoot, aoDescendants, 'lụa tơ tằm')).toBe(true);
    expect(matchesHierarchySearch(aoRoot, aoDescendants, 'bt-99')).toBe(true);
    expect(matchesHierarchySearch(aoRoot, aoDescendants, 'xanh navy')).toBe(false);
    expect(feProductHierarchy.matchesHierarchySearch(aoRoot, aoDescendants, 'xxl')).toBe(true);
  });

  it('does not match stripped cost attributes when stripCostFromAttributes is true', () => {
    const root = { id: 1, sku: 'ROOT', name: 'Gốc' };
    const descendants = [{ id: 2, sku: 'ROOT_1', name: 'Con', attributes: { size: 'M', cost_price: 998877 } }];
    expect(matchesHierarchySearch(root, descendants, '998877', { stripCostFromAttributes: true })).toBe(false);
    expect(matchesHierarchySearch(root, descendants, '998877', { stripCostFromAttributes: false })).toBe(true);
  });

  it('computes baseSku for variants tab rule', () => {
    expect(getVariantBaseSku('AO_DO_L')).toBe('AO');
    expect(getVariantBaseSku('AO')).toBe('AO');
    expect(getVariantBaseSku('')).toBe('');
    expect(getVariantBaseSku(null)).toBe('');
  });
});

describe('PAGING-PR5 query validation', () => {
  it('parses roots_only and defaults sort to sku:ASC when roots_only=1', () => {
    expect(parseProductPageQuery({ page: '1', roots_only: '1' }, false)).toMatchObject({
      page: 1,
      pageSize: 20,
      rootsOnly: true,
      sortField: 'sku',
      sortDir: 'ASC',
      activeOnly: true,
    });
    expect(parseProductPageQuery({ page: '1', roots_only: 'true', sort: 'name:desc' }, true)).toMatchObject({
      rootsOnly: true,
      sortField: 'name',
      sortDir: 'DESC',
      activeOnly: false,
    });
    expect(parseProductPageQuery({ page: '1', roots_only: '0' }, false)).toMatchObject({
      rootsOnly: false,
      sortField: 'id',
      sortDir: 'DESC',
    });
  });

  it('rejects invalid roots_only or child query parameters with 400', () => {
    expect(() => parseProductPageQuery({ page: '1', roots_only: 'yes' }, false)).toThrow(BadRequestException);
    expect(() => parseProductChildQuery('abc', {}, false)).toThrow(BadRequestException);
    expect(() => parseProductChildQuery('0', {}, false)).toThrow(BadRequestException);
    expect(() => parseProductChildQuery('5', { page: '1', lite: '1' }, false)).toThrow(BadRequestException);
    expect(() => parseProductChildQuery('5', { page: '1', page_size: '101' }, false)).toThrow(BadRequestException);
    expect(() => parseProductChildQuery('5', { sort: 'cost_price:asc' }, false)).toThrow(BadRequestException);
  });

  it('parses child queries with and without page', () => {
    expect(parseProductChildQuery('12', {}, false)).toEqual({
      id: 12,
      activeOnly: true,
      page: undefined,
      pageSize: undefined,
      q: '',
      sortField: undefined,
      sortDir: undefined,
    });
    expect(parseProductChildQuery('12', { page: '2', page_size: '10', sort: 'sku:asc', q: 'do' }, true)).toEqual({
      id: 12,
      activeOnly: false,
      page: 2,
      pageSize: 10,
      q: 'do',
      sortField: 'sku',
      sortDir: 'ASC',
    });
  });
});

describe('ProductsService & ProductsController tree/variants unit tests (PAGING-PR5)', () => {
  function createHarness(rows: any[]) {
    const productRepo: any = {
      find: jest.fn(async (opts?: any) => {
        let list = [...rows];
        if (opts?.where?.is_active === true) {
          list = list.filter((r) => r.is_active === true);
        }
        if (opts?.where?.id) {
          const ids: number[] = opts.where.id._value ?? [];
          list = list.filter((r) => ids.includes(r.id));
        }
        if (opts?.order?.id === 'DESC') {
          list.sort((a, b) => b.id - a.id);
        }
        return list.map((r) => ({ ...r }));
      }),
      findOne: jest.fn(async (opts?: any) => {
        const id = opts?.where?.id;
        const found = rows.find((r) => r.id === id);
        return found ? { ...found } : null;
      }),
      createQueryBuilder: jest.fn(() => {
        let activeOnly = false;
        let ownSku = '';
        let prefix = '';
        let offsetVal = 0;
        let limitVal = 1000;
        let sortField = 'id';
        let sortDir = 'DESC';
        const qb: any = {
          andWhere: jest.fn((sql: string, params?: any) => {
            if (sql.includes('is_active = true')) activeOnly = true;
            if (params?.ownSku !== undefined) ownSku = params.ownSku;
            if (params?.prefix !== undefined) prefix = String(params.prefix).replace(/%$/, '').replace(/\\([%_\\])/g, '$1');
            return qb;
          }),
          select: jest.fn().mockReturnThis(),
          orderBy: jest.fn((field: string, dir: string) => {
            sortField = field.replace(/^p\./, '');
            sortDir = dir;
            return qb;
          }),
          addOrderBy: jest.fn().mockReturnThis(),
          offset: jest.fn((n: number) => { offsetVal = n; return qb; }),
          limit: jest.fn((n: number) => { limitVal = n; return qb; }),
          _filter() {
            let list = rows.filter((r) => r.sku && r.sku !== ownSku && r.sku.startsWith(prefix));
            if (activeOnly) list = list.filter((r) => r.is_active === true);
            list.sort((a, b) => {
              const dir = sortDir === 'ASC' ? 1 : -1;
              if (sortField === 'id') return (a.id - b.id) * dir;
              return String(a[sortField] || '').localeCompare(String(b[sortField] || '')) * dir || b.id - a.id;
            });
            return list;
          },
          getCount: jest.fn(async () => qb._filter().length),
          getRawMany: jest.fn(async () => qb._filter().slice(offsetVal, offsetVal + limitVal).map((r) => ({ id: r.id }))),
        };
        return qb;
      }),
    };
    const componentRepo: any = { find: jest.fn().mockResolvedValue([]) };
    const service = new ProductsService(
      productRepo, null as any, componentRepo, null as any, null as any, null as any, null as any, null as any, null as any, null as any,
    );
    const makeController = (canViewCost: boolean) => new ProductsController(service, {
      canViewCostPrice: jest.fn().mockResolvedValue(canViewCost),
    } as any);
    return { service, makeController };
  }

  const rows = [
    { id: 1, sku: 'ROOT', name: 'Áo gốc', product_type: 'SINGLE', category_id: 1, is_active: true, cost_price: 100, profit_margin: 20, attributes: null },
    { id: 2, sku: 'ROOT_A', name: 'Áo A', product_type: 'SINGLE', category_id: 1, is_active: true, cost_price: 110, profit_margin: 20, attributes: { color: 'Đỏ' } },
    { id: 3, sku: 'ROOT_A_1', name: 'Áo A1', product_type: 'SINGLE', category_id: 1, is_active: true, cost_price: 120, profit_margin: 20, attributes: { size: 'XXL', cost_price: 888999 } },
    { id: 4, sku: 'ROOT_OFF', name: 'Áo Ngừng', product_type: 'SINGLE', category_id: 1, is_active: false, cost_price: 130, profit_margin: 20, attributes: { color: 'Tím' } },
    { id: 5, sku: 'INACT', name: 'Gốc Ngừng', product_type: 'SINGLE', category_id: 1, is_active: false, cost_price: 140, profit_margin: 20, attributes: null },
    { id: 6, sku: 'INACT_1', name: 'Con Ngừng', product_type: 'SINGLE', category_id: 1, is_active: false, cost_price: 150, profit_margin: 20, attributes: null },
  ];

  it('hides inactive roots/descendants and cost fields on roots_only=1', async () => {
    const { makeController } = createHarness(rows);
    const noCost = makeController(false);
    const withCost = makeController(true);

    const resNoCost: any = await noCost.findAll({ user: { id: 1 } }, undefined, undefined, '1', '20', 'XXL', undefined, undefined, undefined, undefined, undefined, '1');
    expect(resNoCost.total).toBe(1);
    expect(resNoCost.items[0].id).toBe(1);
    expect(resNoCost.items[0].childCount).toBe(1);
    expect(resNoCost.items[0].totalDescendantCount).toBe(2);
    expect(resNoCost.items[0]).not.toHaveProperty('children');
    expect(resNoCost.items[0]).not.toHaveProperty('descendants');
    expect(JSON.stringify(resNoCost)).not.toMatch(/cost_price|profit_margin/);

    // Không cho dò cost_price trong attributes của hậu duệ khi không có quyền vốn
    const probeCost: any = await noCost.findAll({ user: { id: 1 } }, undefined, undefined, '1', '20', '888999', undefined, undefined, undefined, undefined, undefined, '1');
    expect(probeCost.total).toBe(0);

    const resWithCost: any = await withCost.findAll({ user: { id: 1 } }, 'true', undefined, '1', '20', undefined, undefined, undefined, undefined, undefined, undefined, '1');
    expect(resWithCost.total).toBe(2);
    expect(resWithCost.items.map((x: any) => x.sku)).toEqual(['INACT', 'ROOT']);
    expect(resWithCost.items[1].cost_price).toBe(100);
  });

  it('serves /products/:id/descendants as array or paged {items,total}, hiding inactive & cost', async () => {
    const { makeController } = createHarness(rows);
    const noCost = makeController(false);
    const withCost = makeController(true);

    const unpaged: any = await noCost.getDescendants('1', { user: { id: 1 } });
    expect(Array.isArray(unpaged)).toBe(true);
    expect(unpaged.map((x: any) => ({ id: x.id, hierarchyLevel: x.hierarchyLevel }))).toEqual([
      { id: 2, hierarchyLevel: 1 },
      { id: 3, hierarchyLevel: 2 },
    ]);
    expect(JSON.stringify(unpaged)).not.toMatch(/cost_price|profit_margin/);

    const paged: any = await withCost.getDescendants('1', { user: { id: 1 } }, 'true', '1', '2');
    expect(paged.total).toBe(3);
    expect(paged.items.map((x: any) => x.id)).toEqual([4, 2]);
    expect(paged.items[0].cost_price).toBe(130);

    await expect(noCost.getDescendants('5', { user: { id: 1 } })).rejects.toThrow(NotFoundException);
    await expect(noCost.getDescendants('999', { user: { id: 1 } })).rejects.toThrow(NotFoundException);
  });

  it('serves /products/:id/variants as array or paged {items,total}, hiding inactive & cost', async () => {
    const { makeController } = createHarness(rows);
    const noCost = makeController(false);
    const withCost = makeController(true);

    const unpaged: any = await noCost.getVariants('3', { user: { id: 1 } });
    expect(Array.isArray(unpaged)).toBe(true);
    expect(unpaged.map((x: any) => x.id)).toEqual([2, 1]);
    expect(JSON.stringify(unpaged)).not.toMatch(/cost_price|profit_margin/);

    const paged: any = await withCost.getVariants('1', { user: { id: 1 } }, 'true', '1', '2', undefined, 'sku:asc');
    expect(paged.total).toBe(3);
    expect(paged.items.map((x: any) => x.sku)).toEqual(['ROOT_A', 'ROOT_A_1']);
    expect(paged.items[0].cost_price).toBe(110);

    await expect(noCost.getVariants('5', { user: { id: 1 } })).rejects.toThrow(NotFoundException);
  });
});
