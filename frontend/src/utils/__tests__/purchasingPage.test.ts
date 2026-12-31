import { it } from 'node:test';
import assert from 'node:assert/strict';
import dayjs from 'dayjs';
import {
    antdSorterToPurchasingSort,
    buildSupplierFilterOptions,
    createPurchasingPageGate,
    isPagedPurchasingTab,
    mergePageSelection,
    reconcilePurchasingSelection,
    batchDeleteWarning,
    purchasingPageFallback,
    purchasingPageParams,
    sortToAntdOrder,
    supportsSupplierAndHideDelivered,
    type PurchasingPageFilters,
} from '../purchasingPage.ts';

const baseFilters: PurchasingPageFilters = {
    tab: 'MATERIAL',
    searchText: '',
    dateRange: [null, null],
    hideDelivered: true,
    supplierFilter: 'ALL',
    sort: 'created_at:desc',
};

it('identifies paged tabs and tabs supporting supplier / hide_delivered filters', () => {
    assert.equal(isPagedPurchasingTab('ALL'), true);
    assert.equal(isPagedPurchasingTab('MATERIAL'), true);
    assert.equal(isPagedPurchasingTab('OUTSOURCING'), true);
    assert.equal(isPagedPurchasingTab('POOLED'), true);
    assert.equal(isPagedPurchasingTab('REQ_NPL'), false);
    assert.equal(isPagedPurchasingTab('PURCHASE_RETURNS'), false);

    assert.equal(supportsSupplierAndHideDelivered('MATERIAL'), true);
    assert.equal(supportsSupplierAndHideDelivered('OUTSOURCING'), true);
    assert.equal(supportsSupplierAndHideDelivered('ALL'), false);
    assert.equal(supportsSupplierAndHideDelivered('POOLED'), false);
});

it('builds query params cleanly for ALL/POOLED vs MATERIAL/OUTSOURCING tabs', () => {
    assert.deepEqual(purchasingPageParams({ ...baseFilters, tab: 'ALL' }, 1, 20), {
        page: 1,
        page_size: 20,
        sort: 'created_at:desc',
    });

    assert.deepEqual(
        purchasingPageParams(
            {
                ...baseFilters,
                tab: 'POOLED',
                searchText: 'PO-GOP',
                dateRange: [dayjs('2026-05-01'), dayjs('2026-05-31')],
                sort: 'total_amount:asc',
            },
            2,
            50,
        ),
        {
            page: 2,
            page_size: 50,
            sort: 'total_amount:asc',
            type: 'POOLED',
            q: 'PO-GOP',
            date_from: '2026-05-01',
            date_to: '2026-05-31',
        },
    );

    assert.deepEqual(
        purchasingPageParams({ ...baseFilters, supplierFilter: 'NONE', hideDelivered: false }, 1, 100),
        {
            page: 1,
            page_size: 100,
            sort: 'created_at:desc',
            type: 'MATERIAL',
            hide_delivered: '0',
            supplier_groups: '1',
            supplier_id: 'none',
        },
    );

    assert.deepEqual(
        purchasingPageParams({ ...baseFilters, tab: 'OUTSOURCING', supplierFilter: 42 }, 3, 20),
        {
            page: 3,
            page_size: 20,
            sort: 'created_at:desc',
            type: 'OUTSOURCING',
            hide_delivered: '1',
            supplier_groups: '1',
            supplier_id: 42,
        },
    );
});

it('steps back one page when current page becomes empty after mutation', () => {
    assert.equal(purchasingPageFallback(3, 20, { items: [{ id: 1 }], total: 41 }), 3);
    assert.equal(purchasingPageFallback(3, 20, { items: [], total: 40 }), 2);
    assert.equal(purchasingPageFallback(9, 20, { items: [], total: 40 }), 2);
    assert.equal(purchasingPageFallback(2, 20, { items: [], total: 0 }), 1);
    assert.equal(purchasingPageFallback(1, 20, { items: [], total: 0 }), 1);
});

it('discards stale responses and validates response payload in createPurchasingPageGate', () => {
    const gate = createPurchasingPageGate();
    const oldReq = gate.begin();
    const newReq = gate.begin();

    assert.equal(oldReq.current(), false);
    assert.equal(newReq.current(), true);
    assert.equal(oldReq.accept({ items: [{ id: 1 }], total: 1 }), undefined);

    const accepted = newReq.accept({ items: [{ id: 2 }], total: 5, supplier_groups: [] });
    assert.deepEqual(accepted, { items: [{ id: 2 }], total: 5, supplier_groups: [] });

    gate.reset();
    assert.equal(newReq.current(), false);
    assert.equal(newReq.accept({ items: [{ id: 2 }], total: 5 }), undefined);

    const badReq = gate.begin();
    assert.throws(() => badReq.accept({ items: null as any, total: 0 }));
    assert.throws(() => badReq.accept({ items: [], total: -1 }));
});

it('maps sort state to/from Ant Design Table sorter', () => {
    assert.equal(sortToAntdOrder('created_at:desc', 'created_at'), 'descend');
    assert.equal(sortToAntdOrder('created_at:desc', 'po_code'), undefined);
    assert.equal(sortToAntdOrder('po_code:asc', 'po_code'), 'ascend');

    assert.equal(antdSorterToPurchasingSort({ field: 'po_code', order: 'ascend' }), 'po_code:asc');
    assert.equal(antdSorterToPurchasingSort({ columnKey: 'total_amount', order: 'descend' }), 'total_amount:desc');
    assert.equal(antdSorterToPurchasingSort({ field: 'po_code', order: null }), 'created_at:desc');
    assert.equal(antdSorterToPurchasingSort({ field: 'unknown', order: 'ascend' }), 'created_at:desc');
});

it('builds supplier dropdown options with counts, ALL and NONE, plus fallback for missing active supplier', () => {
    const options = buildSupplierFilterOptions(
        [
            { supplier_id: 10, name: 'NCC Vải Demo', count: 12 },
            { supplier_id: null, name: 'Chưa chỉ định NCC', count: 3 },
        ],
        99,
    );
    assert.deepEqual(options, [
        { value: 'ALL', label: 'Tất cả NCC (15)' },
        { value: 10, label: 'NCC Vải Demo (12)' },
        { value: 'NONE', label: 'Chưa chỉ định NCC (3)' },
        { value: 99, label: 'NCC #99 (0)' },
    ]);

    assert.deepEqual(buildSupplierFilterOptions([], 'ALL'), [
        { value: 'ALL', label: 'Tất cả NCC' },
        { value: 'NONE', label: 'Chưa chỉ định NCC (0)' },
    ]);
});

it('merges multi-page selections while keeping items from other pages', () => {
    const page1 = [
        { id: 1, type: 'MATERIAL', status: 'DRAFT', supplier_id: 10 },
        { id: 2, type: 'MATERIAL', status: 'DRAFT', supplier_id: 10 },
    ];
    const page2 = [
        { id: 3, type: 'MATERIAL', status: 'DRAFT', supplier_id: 10 },
        { id: 4, type: 'MATERIAL', status: 'DRAFT', supplier_id: 10 },
    ];

    const afterPage1 = mergePageSelection([], page1, [1, 2]);
    assert.deepEqual(afterPage1.map((x) => x.id), [1, 2]);

    // Turn to page 2, select id 3 (AntD passes [3] when preserveSelectedRowKeys is false)
    const afterPage2 = mergePageSelection(afterPage1, page2, [3]);
    assert.deepEqual(afterPage2.map((x) => x.id), [1, 2, 3]);

    // Turn back to page 1, uncheck id 1 (keep id 2 on page 1 and id 3 on page 2)
    const backToPage1 = mergePageSelection(afterPage2, page1, [2]);
    assert.deepEqual(backToPage1.map((x) => x.id), [3, 2]);
});

it('refreshes selected rows and only drops absent IDs after a complete check', () => {
    const a = { id: 1, type: 'MATERIAL', status: 'DRAFT', po_code: 'A' };
    const b = { ...a, id: 2, po_code: 'B' };
    const c = { ...a, id: 3, po_code: 'C' };
    const updated = { ...a, supplier_id: 7 };
    const page = reconcilePurchasingSelection([a, b, c], [updated, { ...b, status: 'ORDERED' }]);
    assert.deepEqual(page, { kept: [updated, c], removed: ['B'] });
    assert.deepEqual(reconcilePurchasingSelection(page.kept, [updated], true), { kept: [updated], removed: ['C'] });
    const pooled = { ...a, parent_po_id: 4 };
    assert.deepEqual(reconcilePurchasingSelection([a], [pooled]).removed, ['A']);
});

it('warns on partial deletion with codes, fallback IDs and reasons', () => {
    assert.equal(batchDeleteWarning(2, 2), '');
    assert.match(batchDeleteWarning(3, 1, [{ id: 1, po_code: 'A', reason: 'ordered' }, { id: 2, reason: 'missing' }]),
        /2 PO.*A: ordered.*#2: missing/);
    assert.match(batchDeleteWarning(2, 1), /1 PO/);
});
