import { BadRequestException } from '@nestjs/common';
import { performance } from 'perf_hooks';
import { PERMISSION_KEY, RBAC_KEY } from '../../auth/permissions.decorator';
import { ProductsController } from '../products.controller';
import { ProductsService } from '../products.service';
import * as similarity from '../string-similarity.util';
import {
  parseProductPageQuery,
  parseProductSimilarQuery,
  parseProductSummaryQuery,
} from '../products-page.util';
import {
  calculateNameSimilarity,
  findDuplicateProductGroups,
  findDuplicateProductGroupsAsync,
  findSimilarProducts,
  levenshteinDistance,
  levenshteinMyers,
  buildPeq,
} from '../string-similarity.util';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const feSimilarity = require('../../../frontend/src/utils/stringSimilarity');

describe('Pruned duplicate detection equals full FE algorithm (PAGING-PR6-PERF)', () => {
  const makeRandomCatalog = (count: number, seed: number) => {
    let state = seed >>> 0;
    const rnd = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
    const pick = <T,>(arr: T[]) => arr[Math.floor(rnd() * arr.length)];
    const nouns = ['Áo Thun', 'Quần Jean', 'Balo', 'Giày', 'Túi Xách', 'Mũ Lưỡi Trai', 'Ví Da', 'Đồng Hồ'];
    const adjs = ['Cotton', 'Chống Nước', 'Thể Thao', 'Đen', 'Trắng', 'Nam', 'Nữ', 'Cao Cấp', 'Mẫu 1', 'L', 'XL'];
    return Array.from({ length: count }, (_, i) => {
      let name = `${pick(nouns)} ${pick(adjs)} ${pick(adjs)}`;
      const r = rnd();
      if (r < 0.15) name = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
      else if (r < 0.25) name = name.toUpperCase();
      else if (r < 0.3) name = `${name} - ${Math.floor(rnd() * 5)}`;
      else if (r < 0.33) name = pick(['A', 'b', '', 'x1']);
      return {
        id: i + 1,
        sku: `RND-${i + 1}`,
        name: name || null,
        category_id: rnd() < 0.2 ? null : Math.floor(rnd() * 4) + 1,
      };
    });
  };

  it.each([0.3, 0.5, 0.8])('matches FE full O(n^2) result on 600 seeded products at threshold %s', async (threshold) => {
    const catalog = makeRandomCatalog(600, 20261229);
    for (const sameCategoryOnly of [false, true]) {
      const fe = feSimilarity.findDuplicateProductGroups(catalog, { threshold, sameCategoryOnly });
      const be = findDuplicateProductGroups(catalog, { threshold, sameCategoryOnly });
      const beAsync = await findDuplicateProductGroupsAsync(catalog, { threshold, sameCategoryOnly });
      expect(fe.totalGroups).toBeGreaterThan(0);
      expect(JSON.stringify(be)).toBe(JSON.stringify(fe));
      expect(JSON.stringify(beAsync)).toBe(JSON.stringify(fe));
    }
  }, 120000);

  it('Myers bit-parallel Levenshtein equals the classic DP (short and >32 char strings)', () => {
    let state = 99;
    const rnd = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
    const rndStr = (len: number) => Array.from({ length: len }, () => 'abcde '[Math.floor(rnd() * 6)]).join('');
    const pv = new Int32Array(64);
    const mv = new Int32Array(64);
    const check = (a: string, b: string) => {
      const alphabet = new Map<string, number>();
      const ids = (x: string) => Array.from({ length: x.length }, (_, i) => {
        const c = x[i]; // One UTF-16 code unit, including each half of a surrogate pair.
        if (!alphabet.has(c)) alphabet.set(c, alphabet.size);
        return alphabet.get(c)!;
      });
      const ia = ids(a);
      const ib = ids(b);
      expect(levenshteinMyers(buildPeq(ia, alphabet.size), ib, pv, mv)).toBe(levenshteinDistance(a, b));
    };
    check('', '');
    check('', '😀');
    check('😀', '');
    for (const boundary of [32, 64]) {
      const prefix = 'a'.repeat(boundary - 1);
      check(prefix + '😀', prefix + '😃');
      check(prefix + '😀e\u0301', prefix + 'é');
      check(prefix, prefix + '😀');
    }
    for (let t = 0; t < 400; t++) {
      check(rndStr(1 + Math.floor(rnd() * 90)), rndStr(1 + Math.floor(rnd() * 90)));
    }
  });

  it('async version yields to the event loop while computing', async () => {
    const catalog = makeRandomCatalog(1500, 7);
    let ticks = 0;
    const timer = setInterval(() => { ticks++; }, 1);
    try {
      await findDuplicateProductGroupsAsync(catalog, { threshold: 0.3 });
    } finally {
      clearInterval(timer);
    }
    expect(ticks).toBeGreaterThan(0);
  }, 120000);
});

describe('String similarity FE/BE parity (PAGING-PR6)', () => {
  const sampleCatalog = [
    { id: 101, sku: 'SP-01', name: 'Áo Thun Cotton Cổ Tròn - Trắng', category_id: 1, product_type: 'SINGLE', is_active: true, is_flagged: false },
    { id: 102, sku: 'SP-02', name: 'Ao thun cotton co tron trang', category_id: 1, product_type: 'SINGLE', is_active: true, is_flagged: true },
    { id: 103, sku: 'SP-03', name: 'Áo Thun Cotton Cổ Tròn / Trắng L', category_id: 2, product_type: 'SINGLE', is_active: true, is_flagged: false },
    { id: 104, sku: 'SP-04', name: 'Quần Jean Nam Ống Đứng Xanh', category_id: 2, product_type: 'SINGLE', is_active: true, is_flagged: false },
    { id: 105, sku: 'SP-05', name: 'Quần Jean Nam Ống Đứng Xanh Đậm', category_id: 2, product_type: 'SINGLE', is_active: true, is_flagged: false },
    { id: 106, sku: 'SP-06', name: 'Balo Du Lịch Chống Nước', category_id: null, product_type: 'SINGLE', is_active: true, is_flagged: false },
    { id: 107, sku: 'SP-07', name: 'Balo Du Lich Chong Nuoc 20L', category_id: 3, product_type: 'SINGLE', is_active: true, is_flagged: false },
    { id: 108, sku: 'SP-08', name: 'Giày Thể Thao Chạy Bộ', category_id: 4, product_type: 'SINGLE', is_active: true, is_flagged: false },
  ];

  it('matches calculateNameSimilarity on Vietnamese diacritics, punctuation and containment', () => {
    const pairs: [string, string][] = [
      ['Áo Thun Cotton Cổ Tròn - Trắng', 'Ao thun cotton co tron trang'],
      ['Áo-Thun_XL*2026', 'Áo Thun XL 2026'],
      ['Balo Du Lịch Chống Nước', 'Balo Du Lich Chong Nuoc 20L'],
      ['Quần Jean Nam', 'Áo Sơ Mi Nữ'],
      ['', 'Áo'],
      ['SP A', 'sp a'],
    ];
    for (const [a, b] of pairs) {
      expect(calculateNameSimilarity(a, b)).toBe(feSimilarity.calculateNameSimilarity(a, b));
    }
  });

  it.each([
    { threshold: 0.5, sameCategoryOnly: false },
    { threshold: 0.5, sameCategoryOnly: true },
    { threshold: 0.7, sameCategoryOnly: false },
    { threshold: 0.85, sameCategoryOnly: false },
  ])('matches findDuplicateProductGroups with FE for %j', (opts) => {
    const be = findDuplicateProductGroups(sampleCatalog, opts);
    const fe = feSimilarity.findDuplicateProductGroups(sampleCatalog, opts);

    expect(be.totalDuplicates).toBe(fe.totalDuplicates);
    expect(be.totalGroups).toBe(fe.totalGroups);
    expect(be.duplicateProducts.map((p) => ({
      id: p.id,
      groupId: p.duplicateGroupId,
      groupLabel: p.duplicateGroupLabel,
      groupColor: p.duplicateGroupColor,
      maxSimilarity: p.maxSimilarity,
      matches: p.duplicateMatches.map((m) => ({ id: m.product.id, similarity: m.similarity })),
    }))).toEqual(fe.duplicateProducts.map((p: any) => ({
      id: p.id,
      groupId: p.duplicateGroupId,
      groupLabel: p.duplicateGroupLabel,
      groupColor: p.duplicateGroupColor,
      maxSimilarity: p.maxSimilarity,
      matches: p.duplicateMatches.map((m: any) => ({ id: m.product.id, similarity: m.similarity })),
    })));
  });

  it('matches findSimilarProducts with FE', () => {
    const target = { id: 101, name: 'Áo Thun Cotton Cổ Tròn - Trắng', category_id: 1 };
    const be = findSimilarProducts(target, sampleCatalog, { threshold: 0.5 });
    const fe = feSimilarity.findSimilarProducts(target, sampleCatalog, { threshold: 0.5 });
    expect(be.map((m) => ({ id: m.product.id, similarity: m.similarity }))).toEqual(
      fe.map((m: any) => ({ id: m.product.id, similarity: m.similarity })),
    );
  });
});

describe('PAGING-PR6 query validation', () => {
  it('parses mode, duplicates, threshold (% and ratio), same_category_only', () => {
    expect(parseProductPageQuery({
      page: '1',
      mode: 'main',
      duplicates: '1',
      threshold: '65',
      same_category_only: 'true',
    }, false)).toMatchObject({
      page: 1,
      mode: 'MAIN',
      rootsOnly: false,
      duplicates: true,
      threshold: 0.65,
      sameCategoryOnly: true,
      hasExplicitSort: false,
    });

    expect(parseProductPageQuery({
      page: '1',
      mode: 'ROOT',
      duplicates: 'true',
      threshold: '0.75',
    }, true)).toMatchObject({
      mode: 'ROOT',
      rootsOnly: true,
      duplicates: true,
      threshold: 0.75,
      activeOnly: false,
    });

    expect(parseProductSummaryQuery({ mode: 'SEMI', duplicates: '1', threshold: '80' }, false)).toMatchObject({
      mode: 'SEMI',
      duplicates: true,
      threshold: 0.8,
      activeOnly: true,
    });

    expect(parseProductSimilarQuery({ name: 'Áo thun', exclude_id: '5', threshold: '60', limit: '10' }, false)).toEqual({
      name: 'Áo thun',
      excludeId: 5,
      threshold: 0.6,
      sameCategoryOnly: false,
      categoryId: undefined,
      limit: 10,
      page: 1,
      activeOnly: true,
    });
  });

  it('rejects invalid mode, threshold, duplicates, same_category_only, or limit', () => {
    expect(() => parseProductPageQuery({ page: '1', mode: 'INVALID' }, false)).toThrow(BadRequestException);
    expect(() => parseProductPageQuery({ page: '1', mode: 'MAIN', roots_only: '1' }, false)).toThrow(BadRequestException);
    expect(() => parseProductPageQuery({ page: '1', duplicates: 'yes' }, false)).toThrow(BadRequestException);
    expect(() => parseProductPageQuery({ page: '1', same_category_only: '2' }, false)).toThrow(BadRequestException);
    expect(() => parseProductPageQuery({ page: '1', threshold: '29' }, false)).toThrow(BadRequestException);
    expect(() => parseProductPageQuery({ page: '1', threshold: '0.29' }, false)).toThrow(BadRequestException);
    expect(() => parseProductPageQuery({ page: '1', threshold: '101' }, false)).toThrow(BadRequestException);
    expect(() => parseProductPageQuery({ page: '1', threshold: 'abc' }, false)).toThrow(BadRequestException);
    expect(() => parseProductSimilarQuery({ name: 'A', limit: '21' }, false)).toThrow(BadRequestException);
    expect(() => parseProductSimilarQuery({ name: 'A', exclude_id: '0' }, false)).toThrow(BadRequestException);
    expect(() => parseProductSimilarQuery({ name: 'A', page: '0' }, false)).toThrow(BadRequestException);
    expect(() => parseProductSimilarQuery({ name: 'A', page: '501' }, false)).toThrow(BadRequestException);
    expect(parseProductSimilarQuery({ name: 'A', page: '3', limit: '5' }, false)).toMatchObject({ page: 3, limit: 5 });
  });
});

describe('ProductsService & ProductsController summary/duplicates/similar + cache (PAGING-PR6)', () => {
  function createHarness(initialRows: any[]) {
    let rows = JSON.parse(JSON.stringify(initialRows));
    let versionTick = 1;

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
        return JSON.parse(JSON.stringify(list));
      }),
      findOne: jest.fn(async (opts?: any) => {
        const found = rows.find((r) => r.id === opts?.where?.id);
        return found ? { ...found } : null;
      }),
      save: jest.fn(async (entity: any) => {
        versionTick++;
        const id = entity.id ?? Math.max(0, ...rows.map((r) => r.id)) + 1;
        const saved = { ...entity, id };
        const idx = rows.findIndex((r) => r.id === id);
        if (idx >= 0) rows[idx] = saved;
        else rows.push(saved);
        return { ...saved };
      }),
      update: jest.fn(async (id: number, patch: any) => {
        versionTick++;
        const idx = rows.findIndex((r) => r.id === Number(id));
        if (idx >= 0) rows[idx] = { ...rows[idx], ...patch };
        return { affected: idx >= 0 ? 1 : 0 };
      }),
      createQueryBuilder: jest.fn(() => {
        let isCountAgg = false;
        const qb: any = {
          select: jest.fn((expr: string) => {
            if (expr.includes('COUNT(')) isCountAgg = true;
            return qb;
          }),
          addSelect: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          addOrderBy: jest.fn().mockReturnThis(),
          offset: jest.fn().mockReturnThis(),
          limit: jest.fn().mockReturnThis(),
          getRawOne: jest.fn(async () => (
            isCountAgg
              ? { cnt: String(rows.length), max_updated: `2026-12-29T00:00:${String(versionTick).padStart(2, '0')}Z` }
              : null
          )),
          getCount: jest.fn(async () => rows.length),
          getRawMany: jest.fn(async () => rows.map((r) => ({ id: r.id }))),
        };
        return qb;
      }),
    };

    const componentRepo: any = { find: jest.fn().mockResolvedValue([]) };
    const service = new ProductsService(
      productRepo,
      null as any,
      componentRepo,
      null as any,
      null as any,
      null as any,
      null as any,
      null as any,
      null as any,
      null as any,
    );
    const makeController = (canViewCost: boolean) => new ProductsController(service, {
      canViewCostPrice: jest.fn().mockResolvedValue(canViewCost),
    } as any);
    return {
      service,
      productRepo,
      makeController,
      bumpExternalVersion: () => { versionTick++; },
      setRows: (next: any[]) => { rows = next; versionTick++; },
    };
  }

  const catalog = [
    { id: 1, sku: 'AO', name: 'Áo Polo Cơ Bản', category_id: 1, product_type: 'SINGLE', is_active: true, is_flagged: true, cost_price: 100, profit_margin: 20, base_price: 200, quantity_in_stock: 10, attributes: null },
    { id: 2, sku: 'AO_RED', name: 'Áo Polo Cơ Bản Đỏ', category_id: 1, product_type: 'SINGLE', is_active: true, is_flagged: false, cost_price: 110, profit_margin: 20, base_price: 210, quantity_in_stock: 5, attributes: { size: 'M', cost_price: 777111 } },
    { id: 3, sku: 'AO-ALT', name: 'Ao polo co ban', category_id: 2, product_type: 'COMBO', is_active: true, is_flagged: true, cost_price: 120, profit_margin: 20, base_price: 250, quantity_in_stock: 3, attributes: null },
    { id: 4, sku: 'BTP-1', name: 'Vải Cotton 2 Chiều', category_id: 3, product_type: 'SEMI_FINISHED', is_active: true, is_flagged: false, cost_price: 50, profit_margin: 10, base_price: 0, quantity_in_stock: 20, attributes: null },
    { id: 5, sku: 'BTP-2', name: 'Vai cotton 2 chieu', category_id: 3, product_type: 'SEMI_FINISHED', is_active: true, is_flagged: false, cost_price: 55, profit_margin: 10, base_price: 0, quantity_in_stock: 15, attributes: null },
    { id: 6, sku: 'QUAN', name: 'Quần Tây Nam', category_id: 1, product_type: 'SINGLE', is_active: true, is_flagged: false, cost_price: 150, profit_margin: 25, base_price: 300, quantity_in_stock: 8, attributes: null },
    { id: 7, sku: 'QUAN_X', name: 'Quần Tây Nam Đen', category_id: 1, product_type: 'SINGLE', is_active: true, is_flagged: false, cost_price: 160, profit_margin: 25, base_price: 310, quantity_in_stock: 4, attributes: null },
    { id: 8, sku: 'OFF-1', name: 'Áo Polo Ngừng', category_id: 1, product_type: 'SINGLE', is_active: false, is_flagged: false, cost_price: 90, profit_margin: 20, base_price: 180, quantity_in_stock: 0, attributes: null },
  ];

  it('summary returns root_count on status scope and 0/0 when duplicates is off', async () => {
    const { makeController } = createHarness(catalog);
    const api = makeController(true);

    const summaryOff = await api.getSummary('false', 'BTP', '99', 'COMBO', undefined, 'SEMI', '0');
    expect(summaryOff).toEqual({
      root_count: 2, // AO (has AO_RED) + QUAN (has QUAN_X)
      duplicate_count: 0,
      group_count: 0,
    });
  });

  it('summary counts duplicates by mode & config BEFORE secondary filters and shares IDs with list', async () => {
    const { makeController } = createHarness(catalog);
    const api = makeController(false);

    // mode=MAIN, duplicates=1, threshold=50, with secondary filter category_id=2 & kind=COMBO
    const summaryMain = await api.getSummary('false', 'khong-anh-huong', '2', 'COMBO', undefined, 'MAIN', '1', '50', '0');
    const listAllMain: any = await api.findAll(
      { user: { id: 1 } }, 'false', undefined, '1', '50', undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      'MAIN', '1', '50', '0',
    );
    expect(summaryMain.root_count).toBe(2);
    expect(summaryMain.duplicate_count).toBe(listAllMain.total);
    expect(summaryMain.duplicate_count).toBe(5); // Group 1: AO, AO_RED, AO-ALT; Group 2: QUAN, QUAN_X
    expect(summaryMain.group_count).toBe(2);
    expect(JSON.stringify(listAllMain)).not.toMatch(/cost_price|profit_margin/);

    // List with secondary filters (category_id=2, kind=COMBO) filters AFTER grouping, while summary stays 5 / 2
    const filteredList: any = await api.findAll(
      { user: { id: 1 } }, 'false', undefined, '1', '50', undefined, undefined, '2', 'COMBO', undefined, undefined, undefined, undefined,
      'MAIN', '1', '50', '0',
    );
    expect(filteredList.total).toBe(1);
    expect(filteredList.items[0].id).toBe(3);
    expect(filteredList.items[0].duplicateGroupLabel).toBe('Nhóm #1');

    // mode=SEMI only counts SEMI_FINISHED duplicates
    const summarySemi = await api.getSummary('false', undefined, undefined, undefined, undefined, 'SEMI', '1', '50', '0');
    expect(summarySemi).toEqual({ root_count: 2, duplicate_count: 2, group_count: 1 });

    // same_category_only=1 separates AO-ALT (cat 2) from AO/AO_RED (cat 1)
    const summarySameCat = await api.getSummary('false', undefined, undefined, undefined, undefined, 'MAIN', '1', '50', '1');
    expect(summarySameCat).toEqual({ root_count: 2, duplicate_count: 4, group_count: 2 });
  });

  it('blocks cost probe via q in ROOT + duplicates mode when user lacks cost permission', async () => {
    const rootCatalog = [
      ...catalog,
      { id: 9, sku: 'AO2', name: 'Ao Polo Co Ban 2', category_id: 1, product_type: 'SINGLE', is_active: true, is_flagged: false, cost_price: 105, profit_margin: 20, base_price: 205, quantity_in_stock: 6, attributes: null },
      { id: 10, sku: 'AO2_S', name: 'Ao Polo Co Ban 2 S', category_id: 1, product_type: 'SINGLE', is_active: true, is_flagged: false, cost_price: 115, profit_margin: 20, base_price: 215, quantity_in_stock: 4, attributes: null },
    ];
    const { makeController } = createHarness(rootCatalog);
    const noCost = makeController(false);
    const withCost = makeController(true);

    const probe: any = await noCost.findAll(
      { user: { id: 1 } }, 'false', undefined, '1', '20', '777111', undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      'ROOT', '1', '50', '0',
    );
    expect(probe.total).toBe(0);

    const allowed: any = await withCost.findAll(
      { user: { id: 1 } }, 'false', undefined, '1', '20', '777111', undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      'ROOT', '1', '50', '0',
    );
    expect(allowed.total).toBe(1);
    expect(allowed.items[0].id).toBe(1);
  });

  it('serves GET /products/similar capped at 20, excludes exclude_id, and strips cost fields', async () => {
    const many = Array.from({ length: 25 }, (_, idx) => ({
      id: idx + 1,
      sku: `SIM-${idx + 1}`,
      name: `Áo Thun Cotton Mẫu ${idx + 1}`,
      category_id: 1,
      product_type: 'SINGLE',
      base_price: 150000,
      cost_price: 80000,
      quantity_in_stock: 10,
      image_url: null,
      is_active: true,
    }));
    const { makeController } = createHarness(many);
    const api = makeController(false);

    const res: any = await api.getSimilar({ user: { id: 1 } }, 'Áo Thun Cotton Mẫu', '1', '50');
    expect(res.total).toBe(24);
    expect(res.items).toHaveLength(20);
    expect(res.items.some((m: any) => m.product.id === 1)).toBe(false);
    expect(JSON.stringify(res)).not.toMatch(/cost_price|profit_margin/);

    // Trang 2: 4 kết quả còn lại, không trùng trang 1
    const page2: any = await api.getSimilar(
      { user: { id: 1 } }, 'Áo Thun Cotton Mẫu', '1', '50', undefined, undefined, undefined, undefined, '2',
    );
    expect(page2.total).toBe(24);
    expect(page2.items).toHaveLength(4);
    const firstIds = new Set(res.items.map((m: any) => m.product.id));
    expect(page2.items.some((m: any) => firstIds.has(m.product.id))).toBe(false);
  });

  it('caches duplicate groups by data version & TTL and invalidates on write', async () => {
    const { service, productRepo, bumpExternalVersion } = createHarness(catalog);
    const params = parseProductSummaryQuery({ mode: 'MAIN', duplicates: '1', threshold: '50' }, false);

    await service.getSummary(params);
    const callsAfterCold = productRepo.find.mock.calls.length;

    // Warm hit: no additional productRepo.find
    await service.getSummary(params);
    expect(productRepo.find).toHaveBeenCalledTimes(callsAfterCold);

    // Version bump -> recompute
    bumpExternalVersion();
    await service.getSummary(params);
    expect(productRepo.find.mock.calls.length).toBeGreaterThan(callsAfterCold);
    const callsAfterVersionBump = productRepo.find.mock.calls.length;

    // Write invalidation -> recompute
    await service.update(1, { name: 'Áo Polo Cơ Bản Mới' });
    await service.getSummary(params);
    expect(productRepo.find.mock.calls.length).toBeGreaterThan(callsAfterVersionBump);
    const callsAfterWrite = productRepo.find.mock.calls.length;

    // TTL expiration (> 5 minutes) -> recompute
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 60 * 1000);
    try {
      await service.getSummary(params);
      expect(productRepo.find.mock.calls.length).toBeGreaterThan(callsAfterWrite);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('benchmarks 2,000 synthetic products (cold vs warm cache, records timing without hard assert)', async () => {
    const families = ['Áo Thun', 'Quần Jean', 'Balo Laptop', 'Giày Chạy', 'Túi Xách'];
    const synthetic = Array.from({ length: 2000 }, (_, i) => {
      const group = Math.floor(i / 5);
      const fam = families[group % families.length];
      const code = `G${String(group).padStart(3, '0')}`;
      return {
        id: i + 1,
        sku: `BENCH-${String(i + 1).padStart(4, '0')}`,
        name: `${fam} ${code} Mẫu ${(i % 5) + 1}`,
        category_id: (group % 10) + 1,
        product_type: 'SINGLE',
        is_active: true,
        is_flagged: i % 20 === 0,
        cost_price: 1000,
        base_price: 2000,
        quantity_in_stock: 10,
      };
    });

    const { service } = createHarness(synthetic);
    const pageParams = parseProductPageQuery({
      page: '1',
      page_size: '20',
      mode: 'MAIN',
      duplicates: '1',
      threshold: '80',
    }, false);

    const t0 = performance.now();
    const coldPage = await service.findPage(pageParams);
    const coldMs = Math.round((performance.now() - t0) * 100) / 100;

    const t1 = performance.now();
    const warmSummary = await service.getSummary(pageParams);
    const warmMs = Math.round((performance.now() - t1) * 100) / 100;

    const t2 = performance.now();
    const warmPage2 = await service.findPage({ ...pageParams, page: 2 });
    const warmPageMs = Math.round((performance.now() - t2) * 100) / 100;

    console.log(`[PAGING-PR6 BENCHMARK 2000 products] cold=${coldMs}ms, warmSummary=${warmMs}ms, warmPage2=${warmPageMs}ms, total=${coldPage.total}, groups=${warmSummary.group_count}`);

    expect(coldPage.items).toHaveLength(20);
    expect(warmPage2.items).toHaveLength(20);
    expect(coldPage.total).toBe(warmSummary.duplicate_count);
    expect(warmSummary.group_count).toBeGreaterThan(0);
    expect(Number.isFinite(coldMs)).toBe(true);
    expect(Number.isFinite(warmMs)).toBe(true);
  }, 120000);

  const pair = [1, 2].map(id => ({
    id, sku: `DEMO-${id}`, name: 'Áo Demo', product_type: 'SINGLE', is_active: true, is_flagged: false,
  }));
  const duplicateParams = parseProductPageQuery({
    page: '1', page_size: '20', mode: 'MAIN', duplicates: '1', threshold: '80',
  }, false);

  it.each(['page', 'summary'])('recomputes %s and skips stale cache writes after invalidation', async target => {
    const { service, setRows } = createHarness(pair);
    const detect = similarity.findDuplicateProductGroupsAsync;
    let resume!: () => void;
    let started!: () => void;
    const paused = new Promise<void>(resolve => { started = resolve; });
    const gate = new Promise<void>(resolve => { resume = resolve; });
    const spy = jest.spyOn(similarity, 'findDuplicateProductGroupsAsync').mockImplementationOnce(async (rows, options) => {
      started();
      await gate;
      return detect(rows, options);
    });
    try {
      const pending = target === 'page' ? service.findPage(duplicateParams) : service.getSummary(duplicateParams);
      await paused;
      setRows([pair[0], { ...pair[1], sku: 'DEMO-1_X', name: 'XYZ' }]);
      service.invalidateDuplicateCache();
      resume();
      expect(await pending).toEqual(target === 'page'
        ? { items: [], total: 0 }
        : { root_count: 1, duplicate_count: 0, group_count: 0 });
      expect(service['duplicateCache'].size).toBe(1);
      expect((await service.findPage(duplicateParams)).total).toBe(0);
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      resume();
      spy.mockRestore();
    }
  });

  it('releases the shared computation after a rejected candidate load', async () => {
    const { service, productRepo } = createHarness(pair);
    productRepo.find.mockRejectedValueOnce(new Error('load failed'));
    await expect(service.findPage(duplicateParams)).rejects.toThrow('load failed');
    expect((await service.findPage(duplicateParams)).total).toBe(2);
  });

  it('limits retries during detail loads and subtracts missing page rows from total', async () => {
    const { service, productRepo, setRows, bumpExternalVersion } = createHarness(pair);
    const find = productRepo.find.getMockImplementation();
    let loads = 0;
    productRepo.find.mockImplementation((opts: any) => {
      if (opts.where?.id) {
        if (++loads === 1) bumpExternalVersion();
        else setRows([pair[0]]);
      }
      return find(opts);
    });
    const result = await service.findPage(duplicateParams);
    expect(loads).toBe(2);
    expect(result.total).toBe(1);
    expect(result.items.map(item => item.id)).toEqual([1]);
  });

  it('benchmarks 5,000 synthetic products and coalesces concurrent computations', async () => {
    const families = ['Áo Thun', 'Quần Jean', 'Balo Laptop', 'Giày Chạy', 'Túi Xách'];
    const synthetic = Array.from({ length: 5000 }, (_, i) => {
      const group = Math.floor(i / 5);
      return {
        id: i + 1,
        sku: `BENCH5-${String(i + 1).padStart(4, '0')}`,
        name: `${families[group % families.length]} G${String(group).padStart(4, '0')} Mẫu ${(i % 5) + 1}`,
        category_id: (group % 10) + 1,
        product_type: 'SINGLE',
        is_active: true,
        is_flagged: false,
        cost_price: 1000,
        base_price: 2000,
        quantity_in_stock: 10,
      };
    });
    const { service, productRepo } = createHarness(synthetic);
    const pageParams = parseProductPageQuery({ page: '1', page_size: '20', mode: 'MAIN', duplicates: '1', threshold: '80' }, false);

    const t0 = performance.now();
    const [a, b] = await Promise.all([service.findPage(pageParams), service.findPage(pageParams)]);
    const coldMs = Math.round(performance.now() - t0);
    const t1 = performance.now();
    const warmSummary = await service.getSummary(pageParams);
    const warmMs = Math.round(performance.now() - t1);
    console.log(`[PAGING-PR6-PERF BENCHMARK 5000 products] cold(2 concurrent)=${coldMs}ms, warmSummary=${warmMs}ms, total=${a.total}, groups=${warmSummary.group_count}`);
    expect(b.total).toBe(a.total);
    expect(a.total).toBe(warmSummary.duplicate_count);
    // một lần tải ứng viên cho hai request đồng thời
    const candidateLoads = productRepo.find.mock.calls.filter((c: any[]) => c[0]?.select?.includes('is_flagged') && !c[0].select.includes('cost_price')).length;
    expect(candidateLoads).toBe(1);
  }, 120000);

  it('places static summary/similar routes before :id and attaches #727 view permissions directly on methods', () => {
    const proto = ProductsController.prototype;
    const methodNames = Object.getOwnPropertyNames(proto);
    expect(methodNames.indexOf('getSummary')).toBeGreaterThan(-1);
    expect(methodNames.indexOf('getSimilar')).toBeGreaterThan(-1);
    expect(methodNames.indexOf('findOne')).toBeGreaterThan(-1);
    expect(methodNames.indexOf('getSummary')).toBeLessThan(methodNames.indexOf('findOne'));
    expect(methodNames.indexOf('getSimilar')).toBeLessThan(methodNames.indexOf('findOne'));

    const expectedPerm = Reflect.getMetadata(PERMISSION_KEY, proto.findAll);
    const expectedRbac = Reflect.getMetadata(RBAC_KEY, proto.findAll);
    expect(Reflect.getMetadata(PERMISSION_KEY, proto.getSummary)).toEqual(expectedPerm);
    expect(Reflect.getMetadata(RBAC_KEY, proto.getSummary)).toEqual(expectedRbac);
    expect(Reflect.getMetadata(PERMISSION_KEY, proto.getSimilar)).toEqual(expectedPerm);
    expect(Reflect.getMetadata(RBAC_KEY, proto.getSimilar)).toEqual(expectedRbac);
  });
});
