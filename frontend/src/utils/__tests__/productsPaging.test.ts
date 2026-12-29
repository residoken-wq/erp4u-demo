import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    MAX_PRODUCT_CATEGORY_FILTER_IDS,
    MAX_SIMILAR_PAGE,
    productsQueryKey,
    resolveProductsListView,
    pickUntouchedFields,
    parseProductExportRows,
    PRODUCTS_API_CAPABILITIES,
    LatestRequestTracker,
    availableProductStock,
    exceedsProductCategoryLimit,
    loadPatternSources,
    areProductsQueriesEqual,
    areProductsSummaryQueriesEqual,
    buildDescendantsCacheKey,
    buildProductPrintParams,
    buildProductSimilarParams,
    buildProductsListParams,
    buildProductsSummaryParams,
    createDefaultProductsQueryState,
    formatProductSortParam,
    isRequestAbortedError,
    mergeSimilarModalItems,
    normalizeCategoryIdsFilter,
    resolveProductPrintPriceMode,
    resolveRefreshQueryState,
    resolveValidPageAfterLoad,
    sanitizeProductSortField,
    shouldRefetchProductsList,
    shouldRefetchProductsSummary,
    shouldShowBookingColumns,
} from '../productsPaging.ts';

test('export accepts arrays and items envelopes, distinguishing empty results from malformed data', () => {
    const rows = [{ sku: 'DEMO-01' }];
    assert.deepEqual(parseProductExportRows(rows), rows);
    assert.deepEqual(parseProductExportRows({ items: rows }), rows);
    assert.deepEqual(parseProductExportRows({ items: [] }), []);
    for (const invalid of [undefined, null, {}, 'error', { items: {} }, { data: rows }]) {
        assert.equal(parseProductExportRows(invalid), null);
    }
});

test('similar product requests respect the page 500 limit', () => {
    assert.equal(MAX_SIMILAR_PAGE, 500);
    for (const page of [499, 500, 501]) {
        assert.equal(buildProductSimilarParams({ name: 'Demo', page }).page, Math.min(page, 500));
    }
});

test('buildProductsListParams builds expected defaults and active filters', () => {
    const def = createDefaultProductsQueryState();
    assert.deepEqual(buildProductsListParams(def), {
        page: 1,
        page_size: 20,
        mode: 'MAIN',
        roots_only: 0,
        include_inactive: 0,
        duplicates: 0,
    });

    const filtered = {
        ...def,
        page: 3,
        pageSize: 50,
        viewMode: 'ROOT' as const,
        categoryId: 12,
        columnCategoryIds: [12, 15],
        kind: 'COMBO' as const,
        month: '2026-12',
        duplicates: true,
        threshold: 75,
        sameCategoryOnly: true,
        includeInactive: true,
        q: 'áo thun',
        sortField: 'sku' as const,
        sortOrder: 'ascend' as const,
    };

    // Cờ năng lực API đã bật cho printExportApi và columnCategoryIds, bỏ cờ thừa
    assert.deepEqual(PRODUCTS_API_CAPABILITIES, {
        printExportApi: true,
        columnCategoryIds: true,
    });
    assert.equal('monthFilterOnList' in PRODUCTS_API_CAPABILITIES, false);
    assert.equal('computedSort' in PRODUCTS_API_CAPABILITIES, false);

    assert.deepEqual(buildProductsListParams(filtered), {
        page: 3,
        page_size: 50,
        mode: 'ROOT',
        roots_only: 1,
        include_inactive: 1,
        duplicates: 1,
        category_id: 12,
        month: '2026-12',
        kind: 'COMBO',
        threshold: 75,
        same_category_only: 1,
        q: 'áo thun',
        sort: 'sku:asc',
    });

    assert.deepEqual(
        buildProductsListParams(filtered, { columnCategoryIds: false }),
        {
            page: 3,
            page_size: 50,
            mode: 'ROOT',
            roots_only: 1,
            include_inactive: 1,
            duplicates: 1,
            category_id: 12,
            month: '2026-12',
            kind: 'COMBO',
            threshold: 75,
            same_category_only: 1,
            q: 'áo thun',
            sort: 'sku:asc',
        },
    );
});

test('category_ids filter normalizes duplicates/invalid values and caps at 50', () => {
    const raw = [3, '5', 3, -1, 0, 'abc', 8, ...Array.from({ length: 60 }, (_, i) => i + 100)];
    const normalized = normalizeCategoryIdsFilter(raw);
    assert.equal(normalized.length, MAX_PRODUCT_CATEGORY_FILTER_IDS);
    assert.deepEqual(normalized.slice(0, 4), [3, 5, 8, 100]);

    const state = {
        ...createDefaultProductsQueryState(),
        columnCategoryIds: normalized,
    };
    const params = buildProductsListParams(state);
    assert.equal(String(params.category_ids).split(',').length, 50);
});

test('server sort allows price/stock/cost fields and blocks cost_price without permission', () => {
    assert.equal(sanitizeProductSortField('base_price', false), 'base_price');
    assert.equal(sanitizeProductSortField('quantity_in_stock', false), 'quantity_in_stock');
    assert.equal(sanitizeProductSortField('cost_price', true), 'cost_price');
    assert.equal(sanitizeProductSortField('cost_price', false), null);
    assert.equal(sanitizeProductSortField('available_stock', true), null);

    assert.equal(formatProductSortParam('base_price', 'ascend', false), 'base_price:asc');
    assert.equal(formatProductSortParam('quantity_in_stock', 'descend', false), 'quantity_in_stock:desc');
    assert.equal(formatProductSortParam('cost_price', 'ascend', true), 'cost_price:asc');
    assert.equal(formatProductSortParam('cost_price', 'ascend', false), undefined);

    const costSortState = {
        ...createDefaultProductsQueryState(),
        sortField: 'cost_price' as const,
        sortOrder: 'descend' as const,
    };
    assert.equal(buildProductsListParams(costSortState, PRODUCTS_API_CAPABILITIES, { canViewCost: true }).sort, 'cost_price:desc');
    assert.equal('sort' in buildProductsListParams(costSortState, PRODUCTS_API_CAPABILITIES, { canViewCost: false }), false);
});

test('resolveProductPrintPriceMode enforces full only with cost permission', () => {
    assert.equal(resolveProductPrintPriceMode(1, true), 'full');
    assert.equal(resolveProductPrintPriceMode(1, false), 'hide_prices');
    assert.equal(resolveProductPrintPriceMode(2, true), 'hide_prices');
    assert.equal(resolveProductPrintPriceMode(2, false), 'hide_prices');
});

test('buildProductsSummaryParams and buildProductPrintParams omit paging params cleanly', () => {
    const state = {
        ...createDefaultProductsQueryState(),
        page: 4,
        pageSize: 100,
        viewMode: 'FLAGGED' as const,
        columnCategoryIds: [2, 5],
        kind: 'STANDARD' as const,
        duplicates: true,
        threshold: 60,
        sameCategoryOnly: false,
        q: 'hoodie',
        sortField: 'name' as const,
        sortOrder: 'descend' as const,
    };

    assert.equal(formatProductSortParam('name', 'descend'), 'name:desc');
    assert.equal(formatProductSortParam(null, 'ascend'), undefined);

    const summaryParams = buildProductsSummaryParams(state);
    assert.equal('page' in summaryParams, false);
    assert.equal('page_size' in summaryParams, false);
    assert.equal('sort' in summaryParams, false);
    assert.equal('q' in summaryParams, false);
    assert.deepEqual(summaryParams, {
        mode: 'FLAGGED',
        roots_only: 0,
        include_inactive: 0,
        duplicates: 1,
        threshold: 60,
        same_category_only: 0,
    });

    const printParams = buildProductPrintParams({ ...state, duplicates: false, month: '2026-12' }, 'hide_prices');
    assert.equal('page' in printParams, false);
    assert.equal('page_size' in printParams, false);
    assert.deepEqual(printParams, {
        format: 'print',
        price_mode: 'hide_prices',
        mode: 'FLAGGED',
        month: '2026-12',
        include_inactive: 0,
        category_ids: '2,5',
        kind: 'STANDARD',
        q: 'hoodie',
        sort: 'name:desc',
    });
});

test('buildProductSimilarParams enforces limit range 1..20, page, and mergeSimilarModalItems deduplicates', () => {
    assert.deepEqual(
        buildProductSimilarParams({
            name: 'Áo polo',
            excludeId: 9,
            threshold: 65,
            sameCategoryOnly: true,
            categoryId: 3,
            limit: 50,
            page: 2,
            includeInactive: true,
        }),
        {
            name: 'Áo polo',
            threshold: 65,
            limit: 20,
            page: 2,
            exclude_id: 9,
            same_category_only: 1,
            category_id: 3,
            include_inactive: 1,
        },
    );

    const merged = mergeSimilarModalItems(
        [{ product: { id: 1, sku: 'A' } }, { product: { id: 2, sku: 'B' } }],
        [{ product: { id: 2, sku: 'B' } }, { product: { id: 3, sku: 'C' } }],
    );
    assert.equal(merged.addedCount, 1);
    assert.deepEqual(merged.items.map((x) => x.product?.id), [1, 2, 3]);
});

test('resolveValidPageAfterLoad clamps empty pages to last valid page or page 1 when total is 0', () => {
    assert.equal(resolveValidPageAfterLoad(3, 20, 0, 0), 1);
    assert.equal(resolveValidPageAfterLoad(1, 20, 0, 0), null);
    assert.equal(resolveValidPageAfterLoad(3, 20, 0, 40), 2);
    assert.equal(resolveValidPageAfterLoad(5, 20, 0, 40), 2);
    assert.equal(resolveValidPageAfterLoad(3, 20, 1, 41), null);
    assert.equal(resolveValidPageAfterLoad(2, 20, 20, 40), null);
});

test('LatestRequestTracker aborts previous request and tracks active state cleanly', () => {
    const tracker = new LatestRequestTracker();
    assert.equal(tracker.isActive(), false);

    const first = tracker.next();
    assert.equal(tracker.isCurrent(first.seq), true);
    assert.equal(tracker.isActive(), true);
    assert.equal(first.signal.aborted, false);

    const second = tracker.next();
    assert.equal(first.signal.aborted, true);
    assert.equal(tracker.isCurrent(first.seq), false);
    assert.equal(tracker.isCurrent(second.seq), true);
    assert.equal(tracker.isActive(), true);
    assert.equal(second.signal.aborted, false);

    // Completing stale request does not clear active state while newer request is running
    tracker.complete(first.seq);
    assert.equal(tracker.isActive(), true);

    tracker.complete(second.seq);
    assert.equal(tracker.isActive(), false);

    const third = tracker.next();
    assert.equal(tracker.isActive(), true);
    tracker.abort();
    assert.equal(third.signal.aborted, true);
    assert.equal(tracker.isCurrent(third.seq), false);
    assert.equal(tracker.isActive(), false);

    assert.equal(isRequestAbortedError({ name: 'AbortError' }), true);
    assert.equal(isRequestAbortedError({ name: 'CanceledError' }), true);
    assert.equal(isRequestAbortedError({ code: 'ERR_CANCELED' }), true);
    assert.equal(isRequestAbortedError(new Error('network fail')), false);
});

test('shouldShowBookingColumns requires both production package and PRODUCTION:view', () => {
    assert.equal(shouldShowBookingColumns({ hasProduction: true, canViewProduction: true }), true);
    assert.equal(shouldShowBookingColumns({ hasProduction: true, canViewProduction: false }), false);
    assert.equal(shouldShowBookingColumns({ hasProduction: false, canViewProduction: true }), false);
    assert.equal(shouldShowBookingColumns({ hasProduction: false, canViewProduction: false }), false);
});

test('ROOT and duplicate lists allow only simple sorts and single category, and block printing', () => {
    for (const mode of [{ viewMode: 'ROOT' as const }, { duplicates: true }]) {
        const state = { ...createDefaultProductsQueryState(), ...mode, categoryId: 1, columnCategoryIds: [2], sortOrder: 'ascend' as const };
        for (const sortField of ['base_price', 'quantity_in_stock', 'cost_price'] as const) {
            const params = buildProductsListParams({ ...state, sortField });
            assert.equal(params.sort, undefined);
            assert.equal(params.category_id, 1);
            assert.equal(params.category_ids, undefined);
        }
        for (const sortField of ['sku', 'name', 'id'] as const) {
            assert.equal(buildProductsListParams({ ...state, sortField }).sort, sortField + ':asc');
        }
        assert.throws(() => buildProductPrintParams(state, 'full'));
        assert.throws(() => buildProductPrintParams(state, 'hide_prices'));
    }
});

test('category limit counts distinct IDs across both controls', () => {
    const ids = Array.from({ length: 50 }, (_, i) => i + 1);
    assert.equal(exceedsProductCategoryLimit(1, [...ids, '1']), false);
    assert.equal(exceedsProductCategoryLimit(51, ids), true);
    assert.equal(exceedsProductCategoryLimit(null, [...ids, 51]), true);
    const state = { ...createDefaultProductsQueryState(), categoryId: 51, columnCategoryIds: ids };
    assert.throws(() => buildProductsListParams(state), RangeError);
    assert.throws(() => buildProductPrintParams(state, 'full'), RangeError);
});

test('available stock uses approved display value even when zero', () => {
    const row = { quantity_in_stock: 8, approved_booking_stock: 5, display_approved_booking_stock: 0 };
    assert.equal(availableProductStock(row), 8);
    assert.equal(availableProductStock({ ...row, display_approved_booking_stock: 3 }), 5);
});

test('pattern copy pages by category until total and excludes current product', async () => {
    const requests: unknown[] = [];
    const rows = Array.from({ length: 101 }, (_, i) => ({ id: i + 1 }));
    const result = await loadPatternSources(7, 1, async params => {
        requests.push(params);
        return { items: rows.slice((params.page - 1) * 100, params.page * 100), total: rows.length };
    });
    assert.deepEqual(requests, [1, 2].map(page => ({ page, page_size: 100, category_id: 7 })));
    assert.deepEqual(result, rows.slice(1));
});

test('resolveRefreshQueryState and refetch decision helpers prevent redundant list/summary calls', () => {
    const started = { ...createDefaultProductsQueryState(), page: 1, q: 'ao' };
    const current = { ...started, page: 2, categoryId: 9, columnCategoryIds: [9, 10] };

    assert.equal(resolveRefreshQueryState(current, started), current);
    assert.equal(areProductsQueriesEqual(started, current), false);
    assert.equal(
        areProductsQueriesEqual(current, { ...current, columnCategoryIds: [9, 10] }),
        true,
    );
    assert.equal(
        areProductsQueriesEqual(current, { ...current, columnCategoryIds: [9, 11] }),
        false,
    );

    const monthChanged = { ...started, month: '2026-12' };
    assert.equal(shouldRefetchProductsList(started, monthChanged), true);
    assert.equal(shouldRefetchProductsSummary(started, monthChanged), false);

    // Summary không phụ thuộc q, page, sort hay lọc phụ
    const qAndFilterChanged = {
        ...started,
        page: 3,
        pageSize: 50,
        q: 'quan jean',
        categoryId: 7,
        columnCategoryIds: [7, 8],
        kind: 'COMBO' as const,
        sortField: 'base_price' as const,
        sortOrder: 'ascend' as const,
    };
    assert.equal(areProductsSummaryQueriesEqual(started, qAndFilterChanged), true);
    assert.equal(shouldRefetchProductsSummary(started, qAndFilterChanged), false);
    assert.equal(shouldRefetchProductsList(started, qAndFilterChanged), true);

    // Khi duplicates=false, đổi viewMode/threshold không đổi summary; khi duplicates=true thì có
    assert.equal(
        shouldRefetchProductsSummary(started, { ...started, viewMode: 'ROOT', threshold: 80 }),
        false,
    );
    const dupOn = { ...started, duplicates: true };
    assert.equal(shouldRefetchProductsSummary(started, dupOn), true);
    assert.equal(shouldRefetchProductsSummary(dupOn, { ...dupOn, threshold: 70 }), true);
    assert.equal(shouldRefetchProductsSummary(dupOn, { ...dupOn, viewMode: 'SEMI' }), true);
    assert.equal(shouldRefetchProductsSummary(dupOn, { ...dupOn, q: 'moi' }), false);
    assert.equal(shouldRefetchProductsSummary(dupOn, { ...dupOn, includeInactive: true }), true);
});

test('buildDescendantsCacheKey separates active-only and include-inactive caches', () => {
    assert.equal(buildDescendantsCacheKey(42, false), '42:0');
    assert.equal(buildDescendantsCacheKey(42, true), '42:1');
    assert.notEqual(buildDescendantsCacheKey(42, false), buildDescendantsCacheKey(42, true));
});

test('productsQueryKey differs by page/filter and is stable for equal state', () => {
    const a = createDefaultProductsQueryState();
    const b = { ...createDefaultProductsQueryState(), page: 2 };
    assert.equal(productsQueryKey(a), productsQueryKey(createDefaultProductsQueryState()));
    assert.notEqual(productsQueryKey(a), productsQueryKey(b));
});

test('resolveProductsListView hides stale rows and shows error when current query failed', () => {
    const v = resolveProductsListView({ currentKey: 'B', loadedKey: 'A', errorKey: 'B', loading: false });
    assert.deepEqual(v, { showRows: false, showError: true });
    // dang thu lai cung truy vinh loi: van hien loi, khong hien dong cu
    const retry = resolveProductsListView({ currentKey: 'B', loadedKey: 'A', errorKey: 'B', loading: true });
    assert.deepEqual(retry, { showRows: false, showError: true });
});

test('resolveProductsListView keeps rows while refreshing same query', () => {
    const v = resolveProductsListView({ currentKey: 'A', loadedKey: 'A', errorKey: null, loading: true });
    assert.deepEqual(v, { showRows: true, showError: false });
    const idle = resolveProductsListView({ currentKey: 'A', loadedKey: 'A', errorKey: null, loading: false });
    assert.deepEqual(idle, { showRows: true, showError: false });
});

test('resolveProductsListView: old error for another query does not block current rows; unrelated data not shown when idle', () => {
    assert.equal(resolveProductsListView({ currentKey: 'A', loadedKey: 'A', errorKey: 'B', loading: false }).showRows, true);
    assert.equal(resolveProductsListView({ currentKey: 'C', loadedKey: 'A', errorKey: null, loading: false }).showRows, false);
});

test('pickUntouchedFields skips fields user already touched', () => {
    const touched = new Set(['name']);
    const out = pickUntouchedFields({ sku: 'SKU-1', name: 'Server', unit: 'cai' }, (n) => touched.has(n));
    assert.deepEqual(out, { sku: 'SKU-1', unit: 'cai' });
    assert.deepEqual(pickUntouchedFields({ a: 1 }, () => true), {});
});
