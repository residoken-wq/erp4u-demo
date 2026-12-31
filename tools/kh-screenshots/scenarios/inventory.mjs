/**
 * Kịch bản Playwright cho nhóm bài Knowledge Hub Kho (`inventory.ts`).
 * Ưu tiên getByRole / getByText / getByPlaceholder / getByLabel, chỉ dùng dữ liệu giả.
 */

import { boxCenter } from '../cursor-overlay.mjs';
import { blurSidebarSetup } from '../scenario-helpers.mjs';

async function pointAt(page, loc, ctx, timeout = 20_000) {
    if (!ctx?.recordVideo) {
        await loc.scrollIntoViewIfNeeded().catch(() => {});
        return;
    }
    await loc.scrollIntoViewIfNeeded({ timeout }).catch(() => {});
    const box = await loc.boundingBox({ timeout }).catch(() => null);
    if (!box) return;
    const { x, y } = boxCenter(box);
    await page.mouse.move(x, y, { steps: 12 });
    await page.waitForTimeout(120);
}

async function moveClick(page, loc, ctx, opts = {}) {
    const timeout = ctx?.timeout ?? 20_000;
    await loc.waitFor({ state: 'visible', timeout });
    await pointAt(page, loc, ctx, timeout);
    await loc.click({ timeout, ...opts });
}

async function moveHover(page, loc, ctx) {
    const timeout = ctx?.timeout ?? 20_000;
    await loc.waitFor({ state: 'visible', timeout });
    await pointAt(page, loc, ctx, timeout);
    await loc.hover({ timeout });
}

async function moveFill(page, loc, value, ctx) {
    const timeout = ctx?.timeout ?? 20_000;
    await loc.waitFor({ state: 'visible', timeout });
    await pointAt(page, loc, ctx, timeout);
    if (ctx?.recordVideo) {
        await loc.click({ timeout });
        await loc.fill('', { timeout });
        await loc.pressSequentially(String(value), { delay: 20, timeout });
    } else {
        await loc.fill(String(value), { timeout });
    }
}

async function pickDropdownOption(page, pattern, ctx) {
    const dropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last();
    await dropdown.waitFor({ state: 'visible' });
    const item = pattern
        ? dropdown.locator('.ant-select-item-option').filter({ hasText: pattern }).first()
        : dropdown.locator('.ant-select-item-option').first();
    const target = (await item.isVisible().catch(() => false))
        ? item
        : dropdown.locator('.ant-select-item-option').first();
    await moveClick(page, target, ctx);
}

async function openTabAndWait(page, tabPattern, ctx) {
    const tab = page.getByRole('tab', { name: tabPattern }).first();
    const wrap = page.locator('.ant-tabs-nav-wrap').first();
    const box = await tab.boundingBox().catch(() => null);
    const wrapBox = await wrap.boundingBox().catch(() => null);
    const insideWrap = box && box.width > 0 && box.height > 0
        && (!wrapBox || (box.x >= wrapBox.x - 2 && box.x + box.width <= wrapBox.x + wrapBox.width + 2));
    if (insideWrap) {
        await moveClick(page, tab, ctx, { force: true });
        await page.waitForTimeout(250);
        if ((await tab.getAttribute('aria-selected')) === 'true') {
            await page.waitForTimeout(200);
            return;
        }
    }
    const moreBtn = page.locator('.ant-tabs-nav-more:visible').first();
    if (await moreBtn.isVisible().catch(() => false)) {
        await moveClick(page, moreBtn, ctx);
        await page.waitForTimeout(250);
        const menuItem = page.locator('.ant-tabs-dropdown-menu-item, .ant-dropdown-menu-item, [role="menuitem"]').filter({ hasText: tabPattern }).first();
        if (await menuItem.isVisible().catch(() => false)) {
            await moveClick(page, menuItem, ctx);
            await page.waitForTimeout(350);
            return;
        }
        await page.keyboard.press('Escape');
    }
    await tab.scrollIntoViewIfNeeded().catch(() => {});
    await moveClick(page, tab, ctx, { force: true });
    await page.waitForTimeout(350);
}

async function withRoleHelper(ctx, role, fn) {
    const session = await ctx.getSessionForRole(role ?? ctx.role);
    const helperCtx = await ctx.browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: session });
    try {
        const hp = await helperCtx.newPage();
        await hp.goto(new URL('/inventory', ctx.base).href, { waitUntil: 'domcontentloaded' });
        const apiJson = (path, init = {}) => hp.evaluate(async ({ p, o }) => {
            const token = localStorage.getItem('token') || localStorage.getItem('access_token');
            const headers = {
                ...(o.body ? { 'Content-Type': 'application/json' } : {}),
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
            };
            const r = await fetch(p, { ...o, headers });
            const txt = await r.text();
            let data = null;
            try { data = JSON.parse(txt); } catch { data = txt; }
            return { ok: r.ok, status: r.status, data };
        }, { p: path, o: init });
        return await fn({ hp, apiJson });
    } finally {
        await helperCtx.close();
    }
}

async function createTempPo(apiJson, { code, supplierCode = /DEMO-TEST-NCC-01|Test 07|Test 05/i, materialCode = /DEMO-TEST-NPL-01|DEMO-S07-NPL/i, qty = 10, status = 'DRAFT' }) {
    const supRes = await apiJson('/api/suppliers');
    const sups = Array.isArray(supRes.data) ? supRes.data : (supRes.data?.data ?? supRes.data?.items ?? []);
    const sup = sups.find(s => supplierCode.test(String(s.code || '') + ' ' + String(s.name || ''))) || sups[0];
    const matRes = await apiJson('/api/materials');
    const mats = Array.isArray(matRes.data) ? matRes.data : (matRes.data?.data ?? matRes.data?.items ?? []);
    const mat = mats.find(m => materialCode.test(String(m.code || '') + ' ' + String(m.name || ''))) || mats[0];
    if (!sup || !mat) throw new Error('Không tìm thấy NCC hoặc NPL mẫu để tạo PO.');
    const created = await apiJson('/api/purchasing', {
        method: 'POST',
        body: JSON.stringify({
            po_code: code,
            supplier_id: sup.id,
            note: 'PO mẫu minh họa Knowledge Hub',
            items: [{ material_id: mat.id, description: mat.name || mat.code, quantity: qty, unit_price: 10000 }],
        }),
    });
    if (!created.ok) throw new Error(`Tạo PO mẫu thất bại: ${created.status}`);
    let po = created.data;
    if (status === 'SENT' || status === 'CONFIRMED') {
        const s1 = await apiJson(`/api/purchasing/${po.id}/status`, { method: 'POST', body: JSON.stringify({ status: 'SENT' }) });
        if (!s1.ok) throw new Error(`Chuyển SENT thất bại: ${s1.status}`);
        po = s1.data;
    }
    if (status === 'CONFIRMED') {
        const s2 = await apiJson(`/api/purchasing/${po.id}/status`, { method: 'POST', body: JSON.stringify({ status: 'CONFIRMED' }) });
        if (!s2.ok) throw new Error(`Chuyển CONFIRMED thất bại: ${s2.status}`);
        po = s2.data;
    }
    return { po, sup, mat };
}

async function createBookedOrderWithPfo(apiJson, { book = false, confirmBook = false } = {}) {
    const custRes = await apiJson('/api/customers');
    const custs = Array.isArray(custRes.data) ? custRes.data : (custRes.data?.data ?? custRes.data?.items ?? []);
    const cust = custs.find(c => /Khách hàng Test 01|DEMO-TEST-KH-01/i.test(String(c.code || '') + ' ' + String(c.name || ''))) || custs[0];
    const prodRes = await apiJson('/api/products');
    const prods = Array.isArray(prodRes.data) ? prodRes.data : (prodRes.data?.data ?? prodRes.data?.items ?? []);
    const prod = prods.find(p => /^DEMO-TEST-SP-01$/i.test(String(p.sku || ''))) || prods[0];
    if (!cust || !prod) throw new Error('Không tìm thấy Khách hàng hoặc Sản phẩm Test 01.');
    const suffix = String(Date.now()).slice(-4);
    const soRes = await apiJson('/api/sales', {
        method: 'POST',
        body: JSON.stringify({
            customer_id: cust.id,
            status: 'SO_PENDING',
            notes: `Đơn mẫu booking ${suffix}`,
            items: [{ product_id: prod.id, sku: prod.sku, quantity: 1, unit_price: 100000 }],
        }),
    });
    if (!soRes.ok) throw new Error(`Tạo SO mẫu thất bại: ${soRes.status}`);
    const so = soRes.data;
    const pfoCode = `PFO-BK-${suffix}`;
    const pfoRes = await apiJson('/api/planning/pfo/generate', {
        method: 'POST',
        body: JSON.stringify({ orderCode: so.order_code, code: pfoCode }),
    });
    if (!pfoRes.ok) throw new Error(`Tạo PFO mẫu thất bại: ${pfoRes.status}`);
    const pfo = pfoRes.data;
    if (book && so.items?.[0]?.id) {
        await apiJson(`/api/sales/${so.id}/book-items`, {
            method: 'POST',
            body: JSON.stringify({ items: [{ itemId: so.items[0].id, quantity: 1 }] }),
        });
    }
    if (confirmBook) {
        await apiJson(`/api/planning/${pfo.id}/confirm-bookings`, {
            method: 'POST',
            body: JSON.stringify({}),
        });
    }
    return { so, pfo };
}

export default {
    'INV-001': {
        route: '/inventory/warehouses',
        role: 'Quản Lý Kho',
        allowSameOriginWrite: true,
        maxVideoSeconds: 28,
        result: 'Kho mẫu mới được tạo, cập nhật ghi chú, ngừng sử dụng và hiển thị khi lọc “Ngừng sử dụng”.',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-001-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory/warehouses' },
                    { type: 'click', role: 'button', name: /Thêm kho/i },
                    { type: 'wait', role: 'dialog' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const dialog = page.getByRole('dialog').last();
                            const code = `KHO_TEST_${String(Date.now()).slice(-4)}`;
                            ctx.shared.whCode = code;
                            await moveFill(page, dialog.getByLabel(/Mã kho/i), code, ctx);
                            await moveFill(page, dialog.getByLabel(/Tên kho/i), `Kho Test ${code.slice(-4)}`, ctx);
                            await moveFill(page, dialog.getByLabel(/Ghi chú/i), 'Mẫu', ctx);
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-001-step-02-vi.png',
                actions: [
                    { type: 'click', within: 'dialog', role: 'button', name: /Tạo kho/i },
                    { type: 'wait', text: /Đã tạo kho mới/i },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const row = page.getByRole('row', { name: new RegExp(ctx.shared.whCode, 'i') }).first();
                            await row.waitFor({ state: 'visible' });
                            await moveClick(page, row.getByRole('button', { name: /Sửa/i }), ctx);
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            await moveFill(page, dialog.getByLabel(/Ghi chú/i), 'Cập nhật ghi chú', ctx);
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'INV-001-step-03-vi.png',
                actions: [
                    { type: 'click', within: 'dialog', role: 'button', name: /Lưu thay đổi/i },
                    { type: 'wait', text: /Đã cập nhật kho/i },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const row = page.getByRole('row', { name: new RegExp(ctx.shared.whCode, 'i') }).first();
                            await row.waitFor({ state: 'visible' });
                            await moveClick(page, row.getByRole('button', { name: /Ngừng/i }), ctx);
                            await page.waitForTimeout(250);
                        },
                    },
                ],
            },
            {
                stepIndex: 3,
                file: 'INV-001-step-04-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const confirmBtn = page.locator('.ant-popover:not(.ant-popover-hidden)').getByRole("button", { name: /Đồng ý|OK|Xác nhận/i }).last();
                            if (await confirmBtn.isVisible().catch(() => false)) {
                                await moveClick(page, confirmBtn, ctx);
                                await page.waitForTimeout(450);
                            }
                            const statusFilter = page.getByRole('combobox').first();
                            if (await statusFilter.isVisible().catch(() => false)) {
                                await moveClick(page, statusFilter, ctx, { force: true });
                                await pickDropdownOption(page, /Ngừng sử dụng/i, ctx);
                                await page.waitForTimeout(350);
                            }
                        },
                    },
                    { type: 'expect', role: 'row', name: /KHO_TEST_.*Ngừng dùng/i },
                ],
            },
        ],
    },

    'INV-004': {
        route: '/inventory/opening-stock',
        role: 'Quản Lý Kho',
        allowSameOriginWrite: true,
        maxVideoSeconds: 28,
        result: 'Phiếu tồn đầu kỳ được lưu nháp, đối chiếu số liệu và chốt thành công (trạng thái Đã chốt).',
        setup: [
            {
                type: 'custom',
                fn: async ({ ctx }) => {
                    const session = await ctx.getSessionForRole(ctx.role);
                    const helperCtx = await ctx.browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: session });
                    try {
                        const hp = await helperCtx.newPage();
                        await hp.goto(new URL('/inventory/opening-stock', ctx.base).href, { waitUntil: 'domcontentloaded' });
                        const code = `KHO_TDK_${String(Date.now()).slice(-4)}`;
                        ctx.shared.whCode = code;
                        ctx.shared.whName = `Kho TĐK Test ${code.slice(-4)}`;
                        const res = await hp.evaluate(async ({ code, name }) => {
                            const token = localStorage.getItem('token') || localStorage.getItem('access_token');
                            const r = await fetch('/api/inventory/warehouses', {
                                method: 'POST',
                                headers: {
                                    'Content-Type': 'application/json',
                                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                                },
                                body: JSON.stringify({
                                    code,
                                    name,
                                    type: 'GENERAL',
                                    allowed_types: ['PRODUCT', 'MATERIAL'],
                                    color: 'geekblue',
                                    note: 'Kho mẫu tồn đầu kỳ',
                                }),
                            });
                            return { ok: r.ok, status: r.status, body: await r.text() };
                        }, { code, name: ctx.shared.whName });
                        if (!res.ok) throw new Error(`Tạo kho tạm thất bại: ${res.status} ${res.body}`);
                    } finally {
                        await helperCtx.close();
                    }
                },
            },
        ],
        steps: [
            {
                stepIndex: 0,
                file: 'INV-004-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory/opening-stock' },
                    { type: 'click', role: 'button', name: /Lập phiếu tồn đầu kỳ/i },
                    { type: 'wait', role: 'dialog' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const dialog = page.getByRole('dialog').last();
                            await moveClick(page, dialog.getByLabel(/Kho áp dụng/i), ctx, { force: true });
                            await page.keyboard.type(ctx.shared.whCode, { delay: 15 });
                            await page.waitForTimeout(200);
                            await pickDropdownOption(page, new RegExp(`${ctx.shared.whCode}|${ctx.shared.whName}`, 'i'), ctx);
                            await moveFill(page, dialog.getByLabel(/Ghi chú phiếu/i), 'TĐK Test 01', ctx);
                            await moveClick(page, dialog.getByRole('button', { name: /Thêm dòng/i }), ctx);
                            await page.waitForTimeout(250);
                            const row = dialog.getByRole('table').getByRole('row').nth(1);
                            await moveClick(page, row.getByRole('combobox').nth(1), ctx, { force: true });
                            await page.keyboard.type('Sản phẩm Test 01', { delay: 15 });
                            await page.waitForTimeout(250);
                            await pickDropdownOption(page, /DEMO-TEST-SP-01(?![\w-])/i, ctx);
                            await moveFill(page, row.getByRole('spinbutton').first(), '10', ctx);
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-004-step-02-vi.png',
                actions: [
                    { type: 'click', within: 'dialog', role: 'button', name: /Xem trước đối chiếu/i },
                    { type: 'wait', within: 'dialog', text: /Xem trước đối chiếu trước\/sau khi chốt/i },
                ],
            },
            {
                stepIndex: 2,
                file: 'INV-004-step-03-vi.png',
                actions: [
                    { type: 'click', within: 'dialog', role: 'button', name: /Lưu phiếu nháp/i },
                    { type: 'wait', text: /Đã lưu phiếu nháp tồn đầu kỳ/i },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const targetRow = page.getByRole('row', { name: new RegExp(`${ctx.shared.whCode}|${ctx.shared.whName}`, 'i') }).first();
                            await targetRow.waitFor({ state: 'visible' });
                            await moveClick(page, targetRow.getByRole('button', { name: /Đối chiếu \/ Chốt/i }).first(), ctx);
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            const postBtn = dialog.getByRole('button', { name: /Chốt tồn đầu kỳ/i }).first();
                            await moveClick(page, postBtn, ctx);
                            const confirmBtn = page.locator('.ant-popover:not(.ant-popover-hidden)').getByRole('button', { name: /Đồng ý|OK|Xác nhận|Chốt/i }).last();
                            await moveClick(page, confirmBtn, ctx);
                        },
                    },
                    { type: 'expect', within: 'dialog', text: /^Đã chốt$/i },
                ],
            },
        ],
    },

    'INV-005': {
        route: '/inventory',
        role: 'Quản Lý Kho',
        maxVideoSeconds: 26,
        result: 'Hiển thị tồn kho theo từng kho, đối chiếu biến động trong Nhật Ký GD và kết thúc ở danh sách phiếu Xuất NPL gia công.',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-005-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            await openTabAndWait(page, /Toàn bộ hệ thống/i, ctx);
                            const search = page.getByPlaceholder(/Tìm|SKU|Mã/i).first();
                            if (await search.isVisible().catch(() => false)) {
                                await moveFill(page, search, 'Test', ctx);
                                await page.waitForTimeout(300);
                            }
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-005-step-02-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const search = page.getByPlaceholder(/Tìm|SKU|Mã/i).first();
                            if (await search.isVisible().catch(() => false)) {
                                await search.fill('');
                                await page.waitForTimeout(150);
                            }
                            await openTabAndWait(page, /Kho Nguyên Phụ Liệu/i, ctx);
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'INV-005-step-03-vi.png',
                actions: [
                    { type: 'custom', fn: async ({ page, ctx }) => { await openTabAndWait(page, /Nhật Ký GD/i, ctx); } },
                    { type: 'expect', role: 'row', name: /DEMO-TEST-|KHO_/i },
                ],
            },
            {
                stepIndex: 3,
                file: 'INV-005-step-04-vi.png',
                capture: true,
                actions: [
                    { type: 'custom', fn: async ({ page, ctx }) => { await openTabAndWait(page, /Xuất NPL gia công/i, ctx); } },
                    { type: 'expect', role: 'table' },
                ],
            },
        ],
    },

    'INV-006': {
        route: '/inventory',
        role: 'Quản Lý Kho',
        maxVideoSeconds: 24,
        result: 'Bảng Kho Thành Phẩm hiển thị đầy đủ Tồn kho thực tế, Booking, Approve và Tồn kho khả dụng.',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-006-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            await openTabAndWait(page, /Yêu cầu Xuất kho/i, ctx);
                            const expandBtn = page.locator('.ant-tabs-tabpane-active .ant-table-row-expand-icon').first();
                            if (await expandBtn.isVisible().catch(() => false)) {
                                await moveClick(page, expandBtn, ctx);
                                await page.waitForTimeout(300);
                            }
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-006-step-02-vi.png',
                actions: [
                    { type: 'custom', fn: async ({ page, ctx }) => { await openTabAndWait(page, /Kho Thành Phẩm/i, ctx); } },
                    { type: 'expect', role: 'row', name: /DEMO-TEST-SP-01/i },
                ],
            },
        ],
    },

    'INV-020': {
        route: '/inventory',
        role: 'Quản Lý Kho',
        allowSameOriginWrite: true,
        maxVideoSeconds: 24,
        result: 'Thông báo “Chuyển kho thành công” xuất hiện sau khi điều chuyển 1 sản phẩm sang Kho Hàng Lỗi.',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-020-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            await openTabAndWait(page, /Kho Thành Phẩm/i, ctx);
                            await moveFill(page, page.getByPlaceholder(/Tìm|SKU|Mã/i).first(), 'DEMO-TEST-SP-05', ctx);
                            await page.waitForTimeout(600);
                            const row = page.getByRole('row', { name: /DEMO-TEST-SP-05|Sản phẩm Test 05/i }).first();
                            await row.waitFor({ state: 'visible' });
                            const defectBtn = row.getByTitle(/Báo lỗi/i).first();
                            await moveHover(page, defectBtn, ctx);
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-020-step-02-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const row = page.getByRole('row', { name: /DEMO-TEST-SP-05|Sản phẩm Test 05/i }).first();
                            await moveClick(page, row.getByTitle(/Báo lỗi/i).first(), ctx);
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            const qty = dialog.getByRole('spinbutton').first();
                            if (await qty.isVisible().catch(() => false)) {
                                await moveFill(page, qty, '1', ctx);
                            }
                            const note = dialog.getByLabel(/Ghi chú \/ Lý do/i);
                            if (await note.isVisible().catch(() => false)) {
                                await moveFill(page, note, 'Hàng lỗi Test 01', ctx);
                            }
                        },
                    },
                    { type: 'click', within: 'dialog', role: 'button', name: /Xác nhận Chuyển/i },
                    { type: 'expect', text: /Chuyển kho thành công/i },
                ],
            },
        ],
    },

    'INV-021': {
        route: '/inventory/stocktake',
        role: 'Quản Lý Kho',
        allowSameOriginWrite: true,
        maxVideoSeconds: 28,
        result: 'Phiếu kiểm kê được lập, lưu số đếm thực tế và chốt thành công (trạng thái Đã chốt).',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-021-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory/stocktake' },
                    { type: 'click', role: 'button', name: /Lập phiếu kiểm kê/i },
                    { type: 'wait', role: 'dialog' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const dialog = page.getByRole('dialog').last();
                            await moveClick(page, dialog.getByLabel(/Kho kiểm kê/i), ctx, { force: true });
                            await pickDropdownOption(page, /KHO_TP|Kho Thành Phẩm/i, ctx);
                            await moveClick(page, dialog.getByLabel(/Phạm vi kiểm kê/i), ctx, { force: true });
                            await pickDropdownOption(page, /Chọn thủ công từng mã/i, ctx);
                            const itemSelect = dialog.getByLabel(/Chọn danh sách SKU/i);
                            await moveClick(page, itemSelect, ctx, { force: true });
                            await page.keyboard.type('DEMO-TEST-SP-04', { delay: 15 });
                            await page.waitForTimeout(250);
                            await pickDropdownOption(page, /DEMO-TEST-SP-04|Sản phẩm Test 04/i, ctx);
                            await page.keyboard.press('Escape');
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-021-step-02-vi.png',
                actions: [
                    { type: 'click', within: 'dialog', role: 'button', name: /Tạo phiếu & Chụp số sổ/i },
                    { type: 'wait', text: /Đã lập phiếu/i },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            const input = dialog.getByRole('spinbutton').first();
                            await moveFill(page, input, '49', ctx);
                            await moveClick(page, dialog.getByRole('button', { name: /Lưu số đếm/i }).first(), ctx);
                            await page.getByText(/Đã lưu số đếm thực tế/i).waitFor({ state: 'visible' });
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'INV-021-step-03-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const dialog = page.getByRole('dialog').last();
                            const closeBtn = dialog.getByRole('button', { name: /Chốt kiểm kê/i }).first();
                            await moveClick(page, closeBtn, ctx);
                            const confirmBtn = page.locator('.ant-popover:not(.ant-popover-hidden)').getByRole('button', { name: /Chốt kiểm kê|OK|Xác nhận/i }).last();
                            await moveClick(page, confirmBtn, ctx);
                        },
                    },
                    { type: 'expect', within: 'dialog', text: /^Đã chốt$/i },
                ],
            },
        ],
    },

    'INV-022': {
        route: '/inventory',
        role: 'Quản Lý Kho',
        allowSameOriginWrite: true,
        maxVideoSeconds: 26,
        result: 'Phiếu điều chỉnh tăng kho được xác nhận và ghi nhận mã tham chiếu DC-TEST-01 trong Nhật Ký GD.',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-022-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    { type: 'click', role: 'button', name: /Điều Chỉnh Kho/i },
                    { type: 'wait', role: 'dialog' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const dialog = page.getByRole('dialog').last();
                            await moveClick(page, dialog.getByLabel(/Chọn Kho tác động/i), ctx, { force: true });
                            await pickDropdownOption(page, /KHO_TP|Kho Thành Phẩm/i, ctx);
                            await moveClick(page, dialog.getByText(/NHẬP \(\+\)/i), ctx);
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-022-step-02-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const dialog = page.getByRole('dialog').last();
                            await moveClick(page, dialog.getByLabel(/Mã hàng/i), ctx, { force: true });
                            await page.keyboard.type('Sản phẩm Test 01', { delay: 15 });
                            await page.waitForTimeout(250);
                            await pickDropdownOption(page, /Sản phẩm Test 01|DEMO-TEST-SP-01/i, ctx);
                            await moveFill(page, dialog.getByLabel(/Số lượng/i), '1', ctx);
                            await moveFill(page, dialog.getByLabel(/Mã tham chiếu/i), 'DC-TEST-01', ctx);
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'INV-022-step-03-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const dialog = page.getByRole('dialog').last();
                            await moveFill(page, dialog.getByLabel(/Lý do điều chỉnh/i), 'Kiểm đếm định kỳ Test 01', ctx);
                            await moveClick(page, dialog.getByRole('button', { name: /Xác nhận/i }), ctx);
                            await dialog.waitFor({ state: 'hidden', timeout: 10_000 }).catch(() => {});
                            await page.waitForTimeout(350);
                            await openTabAndWait(page, /Nhật Ký GD/i, ctx);
                        },
                    },
                    { type: 'expect', role: 'row', name: /DC-TEST-01/i },
                ],
            },
        ],
    },

    'INV-025': {
        route: '/inventory/deliveries',
        role: 'Quản Lý Kho',
        maxVideoSeconds: 22,
        result: 'Danh sách giao nhận hiển thị phiếu giao và trạng thái vận đơn của Khách hàng Test.',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-025-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory/deliveries' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const search = page.getByPlaceholder(/Tìm|SO|vận đơn|khách/i).first();
                            if (await search.isVisible().catch(() => false)) {
                                await moveFill(page, search, 'Khách hàng Test', ctx);
                                await page.waitForTimeout(350);
                            }
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-025-step-02-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const row = page.getByRole('row', { name: /DEMO-S06-SO|Khách hàng Test/i }).first();
                            if (await row.isVisible().catch(() => false)) {
                                await moveHover(page, row, ctx);
                            }
                        },
                    },
                    { type: 'expect', role: 'row', name: /DEMO-S06-SO|Khách hàng Test/i },
                ],
            },
        ],
    },

    'INV-029': {
        route: '/inventory/samples',
        role: 'Quản Lý Kho',
        maxVideoSeconds: 22,
        result: 'Hiển thị tồn kho hàng mẫu DEMO-S10-MAU và bảng Lịch sử Nhập/Xuất Mẫu.',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-029-step-01-vi.webp',
                actions: [
                    { type: 'goto', path: '/inventory/samples' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            await openTabAndWait(page, /Tồn Kho Hàng Mẫu/i, ctx);
                            const search = page.getByPlaceholder(/Tìm kiếm SKU/i).first();
                            if (await search.isVisible().catch(() => false)) {
                                await moveFill(page, search, 'DEMO-S10-MAU', ctx);
                                await page.waitForTimeout(250);
                            }
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-029-step-02-vi.webp',
                actions: [
                    { type: 'custom', fn: async ({ page, ctx }) => { await openTabAndWait(page, /Lịch sử Nhập\/Xuất Mẫu/i, ctx); } },
                    { type: 'expect', role: 'row', name: /DEMO-S10-MAU|Xuất|Nhập/i },
                ],
            },
        ],
    },

    'INV-007': {
        route: '/orders',
        role: 'Admin',
        allowSameOriginWrite: true,
        maxVideoSeconds: 26,
        result: 'Đơn bán được giữ kho (Book): hiện thông báo “Đã book thành công 1 sản phẩm” và dòng sản phẩm có nhãn “Giữ chỗ”.',
        setup: [
            {
                type: 'custom',
                fn: async ({ ctx }) => {
                    await withRoleHelper(ctx, 'Admin', async ({ apiJson }) => {
                        const { so } = await createBookedOrderWithPfo(apiJson, { book: false, confirmBook: false });
                        ctx.shared.soCode = so.order_code;
                    });
                },
            },
        ],
        steps: [
            {
                stepIndex: 0,
                file: 'INV-007-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/orders' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const search = page.getByPlaceholder(/Tìm mã đơn|Tìm kiếm|Khách hàng/i).first();
                            if (await search.isVisible().catch(() => false)) {
                                await moveFill(page, search, ctx.shared.soCode, ctx);
                                await page.waitForTimeout(300);
                            }
                            const row = page.getByRole('row', { name: new RegExp(ctx.shared.soCode, 'i') }).first();
                            await moveClick(page, row.getByRole('button').first(), ctx);
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            const bookBtn = dialog.getByRole('button', { name: /Giữ Kho \(Book\)/i }).first();
                            await moveClick(page, bookBtn, ctx);
                        },
                    },
                    { type: 'expect', text: /Đã book thành công/i },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-007-step-02-vi.png',
                capture: false,
                actions: [],
            },
        ],
    },

    'INV-008': {
        route: '/planning',
        role: 'Admin',
        allowSameOriginWrite: true,
        maxVideoSeconds: 24,
        result: 'Booking đã duyệt được hoàn tác và chuyển về trạng thái “Chờ duyệt”.',
        setup: [
            {
                type: 'custom',
                fn: async ({ ctx }) => {
                    await withRoleHelper(ctx, 'Admin', async ({ apiJson }) => {
                        const existing = await apiJson('/api/planning/bookings');
                        const list = Array.isArray(existing.data) ? existing.data : [];
                        const confirmed = list.find(b => b.booking_status === 'CONFIRMED');
                        if (confirmed) {
                            ctx.shared.soCode = confirmed.order_code;
                            return;
                        }
                        const { so } = await createBookedOrderWithPfo(apiJson, { book: true, confirmBook: true });
                        ctx.shared.soCode = so.order_code;
                    });
                },
            },
        ],
        steps: [
            {
                stepIndex: 0,
                file: 'INV-008-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/planning' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            await openTabAndWait(page, /Booking giữ hàng/i, ctx);
                            const search = page.getByPlaceholder(/Tìm SKU/i).first();
                            if (await search.isVisible().catch(() => false)) {
                                await moveFill(page, search, ctx.shared.soCode || 'DEMO', ctx);
                                await page.waitForTimeout(250);
                            }
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-008-step-02-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const revertBtn = page.getByRole('button', { name: /Hoàn tác booking/i }).first();
                            await moveClick(page, revertBtn, ctx);
                            await page.getByRole('dialog').last().waitFor({ state: 'visible' });
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'INV-008-step-03-vi.png',
                actions: [
                    { type: 'click', within: 'dialog', role: 'button', name: /Xác nhận/i },
                    { type: 'expect', role: 'row', name: /Chờ duyệt/i },
                ],
            },
        ],
    },

    'INV-009': {
        route: '/purchasing',
        role: 'Admin',
        maxVideoSeconds: 30,
        allowSameOriginWrite: true,
        result: 'Gửi yêu cầu bổ sung thành công; hệ thống báo “Đã gửi yêu cầu bổ sung … thành công”.',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-009-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const search = page.getByPlaceholder(/Tìm PO/i).first();
                            if (await search.isVisible().catch(() => false)) {
                                await moveFill(page, search, 'PO-GC-PFO2', ctx);
                                await page.waitForTimeout(300);
                            }
                            const row = page.getByRole('row', { name: /PO-GC-PFO2/i }).first();
                            await row.waitFor({ state: 'visible' });
                            // Button 0 là nút mở rộng (+), Button 1 là Xuất Kho NPL
                            await moveClick(page, row.getByRole('button').nth(1), ctx);
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            const addBtn = dialog.getByRole('button', { name: /Y\/c bổ sung/i }).first();
                            await moveClick(page, addBtn, ctx);
                            await page.getByRole('dialog').last().waitFor({ state: 'visible' });
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-009-step-02-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const dialog = page.getByRole('dialog').last();
                            await moveFill(page, dialog.getByRole('spinbutton').first(), '2', ctx);
                            await moveFill(page, dialog.getByRole('textbox').first(), 'Bổ sung NPL Test 01', ctx);
                        },
                    },
                    { type: 'hover', within: 'dialog', role: 'button', name: /Gửi yêu cầu/i },
                    { type: 'expect', within: 'dialog', role: 'button', name: /Gửi yêu cầu/i },
                ],
            },
            {
                // Chỉ cho video: gửi yêu cầu và xem kết quả (không chụp ảnh bước).
                capture: false,
                actions: [
                    { type: 'click', within: 'dialog', role: 'button', name: /Gửi yêu cầu/i },
                    { type: 'expect', text: /Đã gửi yêu cầu bổ sung (NPL|bán thành phẩm) thành công/ },
                ],
            },
        ],
    },

    'INV-010': {
        route: '/purchasing',
        role: 'Admin',
        allowSameOriginWrite: true,
        maxVideoSeconds: 26,
        result: 'Gộp 2 PO nháp thành công và hiển thị PO gộp mới trong tab “PO Gộp”.',
        setup: [
            {
                type: 'custom',
                fn: async ({ ctx }) => {
                    await withRoleHelper(ctx, 'Admin', async ({ apiJson }) => {
                        const s = String(Date.now()).slice(-4);
                        const a = await createTempPo(apiJson, { code: `PO-NPL-A-${s}`, qty: 2, status: 'DRAFT' });
                        const b = await createTempPo(apiJson, { code: `PO-NPL-B-${s}`, qty: 3, status: 'DRAFT' });
                        ctx.shared.poA = a.po.po_code;
                        ctx.shared.poB = b.po.po_code;
                        ctx.shared.supName = a.sup.name;
                    });
                },
            },
        ],
        steps: [
            {
                stepIndex: 0,
                file: 'INV-010-step-00-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            await openTabAndWait(page, /Mua NPL/i, ctx);
                            await openTabAndWait(page, new RegExp(ctx.shared.supName, 'i'), ctx);
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-010-step-01-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            for (const code of [ctx.shared.poA, ctx.shared.poB]) {
                                const row = page.getByRole('row', { name: new RegExp(code, 'i') }).first();
                                await row.waitFor({ state: 'visible' });
                                await moveClick(page, row.getByRole('checkbox').first(), ctx);
                            }
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'INV-010-step-02-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            await moveClick(page, page.getByRole('button', { name: /Gộp PO/i }).first(), ctx);
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            await moveClick(page, dialog.getByRole('combobox').first(), ctx, { force: true });
                            await pickDropdownOption(page, new RegExp(ctx.shared.supName, 'i'), ctx);
                            await moveClick(page, dialog.getByRole('button', { name: /Đồng ý|OK/i }).last(), ctx);
                            await page.getByText(/Gộp PO thành công!/i).waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {});
                            await openTabAndWait(page, /PO Gộp/i, ctx);
                        },
                    },
                    { type: 'expect', role: 'row', name: /Gộp|PO/i },
                ],
            },
            {
                stepIndex: 3,
                file: 'INV-010-step-03-vi.png',
                capture: false,
                actions: [],
            },
        ],
    },

    'INV-011': {
        route: '/purchasing',
        role: 'Admin',
        allowSameOriginWrite: true,
        maxVideoSeconds: 24,
        result: 'Nhà cung cấp xác nhận đơn hàng trên Portal NCC và trạng thái chuyển sang “Đã xác nhận”.',
        setup: [
            {
                type: 'custom',
                fn: async ({ ctx }) => {
                    await withRoleHelper(ctx, 'Admin', async ({ apiJson }) => {
                        const s = String(Date.now()).slice(-4);
                        const { po } = await createTempPo(apiJson, { code: `PO-PRT-${s}`, qty: 5, status: 'SENT' });
                        ctx.shared.poCode = po.po_code;
                        ctx.shared.poPortalPath = `/portal/po/${po.uuid}`;
                    });
                },
            },
        ],
        steps: [
            {
                stepIndex: 0,
                file: 'INV-011-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const poLink = page.getByText(new RegExp(ctx.shared.poCode, 'i')).first();
                            await moveClick(page, poLink, ctx);
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            await moveHover(page, dialog.getByRole('button', { name: /Copy Link Portal/i }), ctx);
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-011-step-02-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page, ctx, settle }) => {
                            await page.goto(new URL(ctx.shared.poPortalPath, ctx.base).href, { waitUntil: 'domcontentloaded' });
                            await settle();
                            const confirmOrderBtn = page.getByRole('button', { name: /Xác nhận đơn hàng/i }).first();
                            await moveClick(page, confirmOrderBtn, ctx);
                            const modal = page.getByRole('dialog').last();
                            await modal.waitFor({ state: 'visible' });
                            await moveClick(page, modal.getByRole('button', { name: /^Xác nhận$/i }).last(), ctx);
                        },
                    },
                    { type: 'expect', text: /Đã xác nhận/i },
                ],
            },
        ],
    },

    'INV-012': {
        route: '/purchasing',
        role: 'Admin',
        maxVideoSeconds: 22,
        result: 'Chi tiết PO DEMO-S07-PO hiển thị trạng thái Giao 1 phần và lịch sử phiếu nhập kho trong Quản lý Giao hàng.',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-012-step-00-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    { type: 'custom', fn: async ({ page, ctx }) => { await openTabAndWait(page, /Tất cả PO/i, ctx); } },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-012-step-01-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const search = page.getByPlaceholder(/Tìm PO/i).first();
                            if (await search.isVisible().catch(() => false)) {
                                await moveFill(page, search, 'DEMO-S07-PO', ctx);
                                await page.waitForTimeout(300);
                            }
                            const poLink = page.getByText(/DEMO-S07-PO/i).first();
                            await moveClick(page, poLink, ctx);
                            await page.getByRole('dialog').last().waitFor({ state: 'visible' });
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'INV-012-step-02-vi.png',
                actions: [
                    { type: 'click', within: 'dialog', role: 'tab', name: /Quản lý Giao hàng/i },
                    { type: 'expect', within: 'dialog', text: /Lịch sử Phiếu Nhập Kho/i },
                ],
            },
        ],
    },

    'INV-013': {
        route: '/purchasing',
        role: 'Admin',
        allowSameOriginWrite: true,
        maxVideoSeconds: 28,
        result: 'Phiếu nhập kho NPL được xác nhận nhập 4/10 và PO chuyển sang trạng thái “Giao 1 phần”.',
        setup: [
            {
                type: 'custom',
                fn: async ({ ctx }) => {
                    await withRoleHelper(ctx, 'Admin', async ({ apiJson }) => {
                        const s = String(Date.now()).slice(-4);
                        const { po } = await createTempPo(apiJson, { code: `PO-NHAP-${s}`, qty: 10, status: 'CONFIRMED' });
                        ctx.shared.poCode = po.po_code;
                    });
                },
            },
        ],
        steps: [
            {
                stepIndex: 0,
                file: 'INV-013-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const poLink = page.getByText(new RegExp(ctx.shared.poCode, 'i')).first();
                            await moveClick(page, poLink, ctx);
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            await moveClick(page, dialog.getByRole('button', { name: /Tạo Phiếu Kho/i }).first(), ctx);
                            await dialog.waitFor({ state: 'hidden', timeout: 10_000 }).catch(() => {});
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-013-step-02-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            await openTabAndWait(page, /Nhập chờ duyệt/i, ctx);
                            const row = page.getByRole('row', { name: new RegExp(ctx.shared.poCode, 'i') }).first();
                            await row.waitFor({ state: 'visible' });
                            await moveClick(page, row.getByRole('button', { name: /Nhập Kho/i }).first(), ctx);
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            const qtyInput = dialog.getByRole('table').getByRole('spinbutton').first();
                            await moveFill(page, qtyInput, '4', ctx);
                            await moveClick(page, dialog.getByRole('button', { name: /Xác nhận Nhập Kho/i }).last(), ctx);
                            await dialog.waitFor({ state: 'hidden', timeout: 10_000 }).catch(() => {});
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'INV-013-step-03-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    { type: 'expect', role: 'row', name: /PO-NHAP-.*Giao 1 phần/i },
                ],
            },
        ],
    },

    'INV-018': {
        route: '/purchasing',
        role: 'Admin',
        allowSameOriginWrite: true,
        maxVideoSeconds: 28,
        result: 'Phiếu nhập thành phẩm từ PO gia công được tạo và xác nhận nhập kho thành công.',
        setup: [
            {
                type: 'custom',
                fn: async ({ ctx }) => {
                    await withRoleHelper(ctx, 'Admin', async ({ apiJson }) => {
                        const supRes = await apiJson('/api/suppliers');
                        const sups = Array.isArray(supRes.data) ? supRes.data : (supRes.data?.data ?? supRes.data?.items ?? []);
                        const sup = sups.find(s => /Test 04|PROCESSING/i.test(String(s.code || '') + ' ' + String(s.type || ''))) || sups[0];
                        const prodRes = await apiJson('/api/products');
                        const prods = Array.isArray(prodRes.data) ? prodRes.data : (prodRes.data?.data ?? prodRes.data?.items ?? []);
                        const prod = prods.find(p => /^DEMO-TEST-SP-01$/i.test(String(p.sku || ''))) || prods[0];
                        const plansRes = await apiJson('/api/planning');
                        const plans = Array.isArray(plansRes.data) ? plansRes.data : [];
                        const pfo = plans.find(p => p.status === 'DRAFT') || plans[0];
                        if (!sup || !prod || !pfo) throw new Error('Thiếu dữ liệu mẫu PFO/NCC/SP để tạo PO gia công.');
                        await apiJson(`/api/planning/pfo/${pfo.id}/process-routing`, {
                            method: 'POST',
                            body: JSON.stringify({
                                routing: [{
                                    step_name: 'Gia công Test',
                                    vendor_id: sup.id,
                                    vendor_name: sup.name,
                                    product_id: prod.id,
                                    product_name: prod.name,
                                    unit_price: 30000,
                                    planned_quantity: 2,
                                }],
                            }),
                        });
                        await apiJson(`/api/planning/pfo/${pfo.id}/generate-pos`, { method: 'POST', body: JSON.stringify({}) });
                        const posRes = await apiJson(`/api/planning/pfo/${pfo.id}/pos`);
                        const gcList = posRes.data?.pos_gc || [];
                        const gcPo = gcList[0];
                        if (!gcPo) throw new Error('Không sinh được PO gia công từ PFO.');
                        await apiJson(`/api/purchasing/${gcPo.id}/status`, { method: 'POST', body: JSON.stringify({ status: 'SENT' }) });
                        await apiJson(`/api/purchasing/${gcPo.id}/status`, { method: 'POST', body: JSON.stringify({ status: 'CONFIRMED' }) });
                        ctx.shared.poCode = gcPo.po_code;
                    });
                },
            },
        ],
        steps: [
            {
                stepIndex: 0,
                file: 'INV-018-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const poLink = page.getByText(new RegExp(ctx.shared.poCode, 'i')).first();
                            await moveClick(page, poLink, ctx);
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            const btpTab = dialog.getByRole('tab', { name: /Bán thành phẩm/i }).first();
                            if (await btpTab.isVisible().catch(() => false)) {
                                await moveClick(page, btpTab, ctx);
                            }
                            await moveClick(page, dialog.getByRole('button', { name: /Tạo Phiếu Kho/i }).first(), ctx);
                            await dialog.waitFor({ state: 'hidden', timeout: 10_000 }).catch(() => {});
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-018-step-02-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            await openTabAndWait(page, /Nhập chờ duyệt/i, ctx);
                            const row = page.getByRole('row', { name: new RegExp(ctx.shared.poCode, 'i') }).first();
                            await row.waitFor({ state: 'visible' });
                            await moveClick(page, row.getByRole('button', { name: /Nhập Kho/i }).first(), ctx);
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            const qtyInput = dialog.getByRole('table').getByRole('spinbutton').first();
                            await moveFill(page, qtyInput, '2', ctx);
                            await moveClick(page, dialog.getByRole('button', { name: /Xác nhận Nhập Kho/i }).last(), ctx);
                            await dialog.waitFor({ state: 'hidden', timeout: 10_000 }).catch(() => {});
                            await page.waitForTimeout(300);
                            await openTabAndWait(page, /Nhật Ký GD/i, ctx);
                        },
                    },
                    { type: 'expect', role: 'row', name: /DEMO-TEST-SP-01.*Nhập/i },
                ],
            },
        ],
    },

    'INV-026': {
        route: '/orders',
        role: 'Admin',
        allowSameOriginWrite: true,
        maxVideoSeconds: 26,
        result: 'Hiển thị màn hình xác nhận “Đẩy đơn GHTK” cho phiếu giao (dừng trước bước gửi theo quy tắc an toàn).',
        setup: [
            {
                type: 'custom',
                fn: async ({ ctx }) => {
                    await withRoleHelper(ctx, 'Admin', async ({ apiJson }) => {
                        const sos = await apiJson('/api/sales');
                        const list = Array.isArray(sos.data) ? sos.data : (sos.data?.data ?? sos.data?.items ?? []);
                        const so = list.find(s => s.order_code === 'SO-2612-0001') || list.find(s => /Khách hàng Test/i.test(String(s.customer_name || s.customer?.name || '')));
                        if (!so) throw new Error('Không tìm thấy SO mẫu cho INV-026.');
                        ctx.shared.soCode = so.order_code;
                        const delivRes = await apiJson(`/api/sales/${so.id}/delivery`, {
                            method: 'POST',
                            body: JSON.stringify({
                                code: `PXK-GHTK-${String(Date.now()).slice(-4)}`,
                                date: new Date().toISOString().slice(0, 10),
                                note: 'Phiếu mẫu kiểm thử GHTK',
                                delivery_address: '123 Đường Demo, Quận 1, TP.HCM',
                                contact_name: 'Khách hàng Test 01',
                                contact_phone: '0900000001',
                                shipping_carrier: 'GHTK',
                                shipping_provider: 'GHTK',
                                status: 'PENDING_EXPORT',
                                items: [],
                            }),
                        });
                        if (delivRes.ok && delivRes.data?.code) {
                            ctx.shared.deliveryCode = delivRes.data.code;
                        }
                    });
                },
            },
        ],
        steps: [
            {
                stepIndex: 0,
                file: 'INV-026-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/orders' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const search = page.getByPlaceholder(/Tìm mã đơn|Tìm kiếm|Khách hàng/i).first();
                            if (await search.isVisible().catch(() => false)) {
                                await moveFill(page, search, ctx.shared.soCode, ctx);
                                await page.waitForTimeout(300);
                            }
                            const row = page.getByRole('row', { name: new RegExp(ctx.shared.soCode, 'i') }).first();
                            await moveClick(page, row.getByRole('button').first(), ctx);
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            await moveClick(page, dialog.getByRole('tab', { name: /^(Giao hàng & Kho|GH)$/i }), ctx, { force: true });
                            await page.waitForTimeout(450);
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-026-step-02-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const dialog = page.getByRole('dialog').last();
                            const delivRow = ctx.shared.deliveryCode
                                ? dialog.getByRole('row', { name: new RegExp(ctx.shared.deliveryCode, 'i') }).first()
                                : dialog.locator('.ant-tabs-tabpane-active tbody tr:not(.ant-table-placeholder)').last();
                            await delivRow.waitFor({ state: 'visible' });
                            await moveClick(page, delivRow.getByRole('button').last(), ctx);
                            const ghtkItem = page.locator('.ant-dropdown-menu-item, [role="menuitem"]').filter({ hasText: /Đẩy đơn sang GHTK/i }).first();
                            await moveClick(page, ghtkItem, ctx);
                        },
                    },
                    { type: 'expect', within: 'dialog', role: 'button', name: /Vẫn tạo Demo|Đẩy đơn GHTK/i },
                ],
            },
        ],
    },

    'INV-019': {
        route: '/inventory',
        role: 'Quản Lý Kho',
        allowSameOriginWrite: true,
        maxVideoSeconds: 24,
        result: 'Phiếu xuất kho chờ duyệt được xác nhận và chuyển sang tab “Phiếu Xuất kho” (trạng thái Đã xuất kho).',
        setup: [
            {
                type: 'custom',
                fn: async ({ ctx }) => {
                    await withRoleHelper(ctx, 'Admin', async ({ apiJson }) => {
                        const custRes = await apiJson('/api/customers');
                        const custs = Array.isArray(custRes.data) ? custRes.data : (custRes.data?.data ?? custRes.data?.items ?? []);
                        const cust = custs.find(c => /Khách hàng Test 01|DEMO-TEST-KH-01/i.test(String(c.code || '') + ' ' + String(c.name || ''))) || custs[0];
                        const prodRes = await apiJson('/api/products');
                        const prods = Array.isArray(prodRes.data) ? prodRes.data : (prodRes.data?.data ?? prodRes.data?.items ?? []);
                        const prod = prods.find(p => /^DEMO-TEST-SP-01$/i.test(String(p.sku || ''))) || prods[0];
                        const soRes = await apiJson('/api/sales', {
                            method: 'POST',
                            body: JSON.stringify({
                                customer_id: cust.id,
                                status: 'SO_PENDING',
                                notes: 'Đơn mẫu xuất kho Test',
                                items: [{ product_id: prod.id, sku: prod.sku, quantity: 1, unit_price: 100000 }],
                            }),
                        });
                        const so = soRes.data;
                        const pxkCode = `PXK-DEMO-${String(Date.now()).slice(-4)}`;
                        await apiJson(`/api/sales/${so.id}/delivery`, {
                            method: 'POST',
                            body: JSON.stringify({
                                code: pxkCode,
                                date: new Date().toISOString().slice(0, 10),
                                note: 'Xuất kho mẫu Knowledge Hub',
                                delivery_address: '123 Đường Demo, TP.HCM',
                                contact_name: 'Khách hàng Test 01',
                                contact_phone: '0900000001',
                                shipping_carrier: 'Chành xe / Nội bộ',
                                status: 'PENDING_EXPORT',
                                items: [{ sku: prod.sku, quantity: 1 }],
                            }),
                        });
                        ctx.shared.pxkCode = pxkCode;
                    });
                },
            },
        ],
        steps: [
            {
                stepIndex: 0,
                file: 'INV-019-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            await openTabAndWait(page, /Yêu cầu Xuất kho/i, ctx);
                            const row = page.getByRole('row', { name: new RegExp(ctx.shared.pxkCode, 'i') }).first();
                            await row.waitFor({ state: 'visible' });
                            const expandBtn = row.locator('.ant-table-row-expand-icon').first();
                            if (await expandBtn.isVisible().catch(() => false)) {
                                await moveClick(page, expandBtn, ctx);
                                await page.waitForTimeout(300);
                            }
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-019-step-02-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const row = page.getByRole('row', { name: new RegExp(ctx.shared.pxkCode, 'i') }).first();
                            await moveClick(page, row.getByRole('button', { name: /Xuất Kho/i }).first(), ctx);
                            const confirmBtn = page.locator('.ant-popover:not(.ant-popover-hidden)').getByRole('button', { name: /Đồng ý|OK|Xác nhận|Yes/i }).last();
                            await moveClick(page, confirmBtn, ctx);
                            await page.getByText(/Đã xác nhận xuất kho/i).first().waitFor({ state: 'visible', timeout: 3_000 }).catch(() => {});
                            await openTabAndWait(page, /^\s*Phiếu Xuất kho\s*$/i, ctx);
                        },
                    },
                    { type: 'expect', role: 'row', name: /Đã xuất kho/i },
                ],
            },
        ],
    },

    'INV-027': {
        route: '/orders',
        role: 'Admin',
        maxVideoSeconds: 24,
        result: 'Hiển thị biểu mẫu xác nhận đặt xe Lalamove với nút “Xác nhận Đặt Xe Lalamove” (dừng trước bước đặt xe).',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-027-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/orders' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const row = page.getByRole('row', { name: /SO-2612-0001|Khách hàng Test 01/i }).first();
                            await moveClick(page, row.getByRole('button').first(), ctx);
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            await moveClick(page, dialog.getByRole('tab', { name: /^(Giao hàng & Kho|GH)$/i }), ctx, { force: true });
                            await page.waitForTimeout(450);
                            const delivRow = dialog.locator('.ant-tabs-tabpane-active tbody tr:not(.ant-table-placeholder)').last();
                            await moveClick(page, delivRow.getByRole('button').last(), ctx);
                            await page.waitForTimeout(250);
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-027-step-02-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const lalamoveItem = page.locator('.ant-dropdown-menu-item, [role="menuitem"]').filter({ hasText: /Đặt xe Lalamove/i }).first();
                            await moveClick(page, lalamoveItem, ctx);
                            await page.getByRole('dialog').last().waitFor({ state: 'visible' });
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'INV-027-step-03-vi.png',
                actions: [
                    { type: 'hover', within: 'dialog', role: 'button', name: /Xác nhận Đặt Xe Lalamove/i },
                    { type: 'expect', within: 'dialog', role: 'button', name: /Xác nhận Đặt Xe Lalamove/i },
                ],
            },
        ],
    },

    'INV-023': {
        route: '/purchasing',
        role: 'Admin',
        allowSameOriginWrite: true,
        maxVideoSeconds: 28,
        result: 'Phiếu trả hàng NCC được gửi Kho xác nhận xuất trả và kế toán chốt tất toán thành công.',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-023-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const search = page.getByPlaceholder(/Tìm PO/i).first();
                            if (await search.isVisible().catch(() => false)) {
                                await moveFill(page, search, 'DEMO-S07-PO', ctx);
                                await page.waitForTimeout(300);
                            }
                            const poLink = page.getByText(/DEMO-S07-PO/i).first();
                            await moveClick(page, poLink, ctx);
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            await moveClick(page, dialog.getByRole('tab', { name: /Quản lý Giao hàng/i }), ctx);
                            await page.waitForTimeout(350);
                            await moveClick(page, dialog.getByRole('button', { name: /Trả hàng NCC/i }).first(), ctx);
                            const retDlg = page.getByRole('dialog').last();
                            await retDlg.waitFor({ state: 'visible' });
                            await moveClick(page, retDlg.getByRole('table').getByRole('checkbox').first(), ctx);
                            await moveFill(page, retDlg.getByRole('table').getByRole('spinbutton').first(), '1', ctx);
                            await moveFill(page, retDlg.getByPlaceholder(/Vải lỗi/i).first(), 'Hàng lỗi Test 01', ctx);
                            await moveClick(page, retDlg.getByRole('button', { name: /Gửi Kho xác nhận/i }).first(), ctx);
                            await page.getByText(/Đã tạo phiếu trả hàng NCC/i).first().waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {});
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-023-step-02-vi.png',
                capture: false,
                actions: [],
            },
            {
                stepIndex: 2,
                file: 'INV-023-step-03-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            await openTabAndWait(page, /Trả hàng NCC/i, ctx);
                            const confirmBtn = page.locator('.ant-tabs-tabpane-active').getByRole('button', { name: /Xác nhận xuất/i }).first();
                            await moveClick(page, confirmBtn, ctx);
                            const dlg = page.getByRole('dialog').last();
                            await dlg.waitFor({ state: 'visible' });
                            await moveClick(page, dlg.getByRole('button', { name: /Xác nhận xuất trả NCC/i }).last(), ctx);
                            await page.getByText(/Đã xác nhận xuất trả/i).first().waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {});
                        },
                    },
                ],
            },
            {
                stepIndex: 3,
                file: 'INV-023-step-04-vi.png',
                actions: [
                    { type: 'goto', path: '/finance' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            await openTabAndWait(page, /Trả hàng NCC/i, ctx);
                            const settleBtn = page.locator('.ant-tabs-tabpane-active').getByRole('button', { name: /Chốt Kế toán/i }).first();
                            await moveClick(page, settleBtn, ctx);
                            const dlg = page.getByRole('dialog').last();
                            await dlg.waitFor({ state: 'visible' });
                            await moveClick(page, dlg.getByRole('button', { name: /Xác nhận chốt tất toán/i }).last(), ctx);
                            await dlg.waitFor({ state: 'hidden', timeout: 10_000 }).catch(() => {});
                            const statusSelect = page.locator('.ant-tabs-tabpane-active').getByRole('combobox').first();
                            if (await statusSelect.isVisible().catch(() => false)) {
                                await moveClick(page, statusSelect, ctx, { force: true });
                                await pickDropdownOption(page, /Hoàn tất/i, ctx);
                                await page.waitForTimeout(350);
                            }
                        },
                    },
                    { type: 'expect', role: 'row', name: /PTN-.*Hoàn tất/i },
                ],
            },
        ],
    },

    'INV-024': {
        route: '/orders',
        role: 'Admin',
        allowSameOriginWrite: true,
        maxVideoSeconds: 28,
        result: 'Phiếu khách trả hàng được gửi duyệt, duyệt, kho xác nhận nhập lại và hiển thị chờ kế toán tại /finance.',
        setup: [
            {
                type: 'custom',
                fn: async ({ ctx }) => {
                    await withRoleHelper(ctx, 'Admin', async ({ apiJson }) => {
                        const sos = await apiJson('/api/sales');
                        const list = Array.isArray(sos.data) ? sos.data : [];
                        for (const code of ['DEMO-S03-SO', 'DEMO-S04-SO', 'DEMO-S02-SO']) {
                            const so = list.find(s => s.order_code === code);
                            if (!so) continue;
                            const ret = await apiJson(`/api/sales/${so.id}/returnable`);
                            if (Number(ret.data?.total_returnable_quantity || 0) > 0) {
                                ctx.shared.soCode = code;
                                return;
                            }
                        }
                        const s04 = list.find(s => s.order_code === 'DEMO-S04-SO');
                        if (s04) {
                            const rets = await apiJson(`/api/sales/${s04.id}/returns`);
                            const pending = (Array.isArray(rets.data) ? rets.data : []).find(r => r.status === 'PENDING_APPROVAL');
                            if (pending) {
                                await apiJson(`/api/sales/${s04.id}/returns/${pending.id}/cancel`, {
                                    method: 'POST',
                                    body: JSON.stringify({ reason: 'Reset demo test' }),
                                });
                            }
                            ctx.shared.soCode = 'DEMO-S04-SO';
                        }
                    });
                },
            },
        ],
        steps: [
            {
                stepIndex: 0,
                file: 'INV-024-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/orders' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const targetCode = ctx.shared.soCode || 'DEMO-S03-SO';
                            const search = page.getByPlaceholder(/Tìm mã đơn|Tìm kiếm|Khách hàng/i).first();
                            if (await search.isVisible().catch(() => false)) {
                                await moveFill(page, search, targetCode, ctx);
                                await page.waitForTimeout(300);
                            }
                            const row = page.getByRole('row', { name: new RegExp(targetCode, 'i') }).first();
                            await moveClick(page, row.getByRole('button').first(), ctx);
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            await moveClick(page, dialog.getByRole('button', { name: /Thêm$/ }).last(), ctx);
                            await moveClick(page, page.getByRole('menuitem', { name: /Khách trả hàng/i }).first(), ctx);
                            await page.getByRole('dialog').last().waitFor({ state: 'visible' });
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-024-step-02-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const dialog = page.getByRole('dialog').last();
                            await moveFill(page, dialog.getByPlaceholder(/Khách đổi size/i).first(), 'Khách Test đổi mẫu', ctx);
                            await moveClick(page, dialog.getByRole('table').getByRole('checkbox').first(), ctx);
                            await moveFill(page, dialog.getByRole('table').getByRole('spinbutton').first(), '1', ctx);
                            await moveClick(page, dialog.getByRole('button', { name: /Gửi duyệt/i }).first(), ctx);
                            await page.getByText(/Đã lập và gửi duyệt/i).first().waitFor({ state: 'visible', timeout: 3_000 }).catch(() => {});
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'INV-024-step-03-vi.png',
                actions: [
                    { type: 'goto', path: '/orders' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            await openTabAndWait(page, /Phiếu trả hàng/i, ctx);
                            const row = page.getByRole('row', { name: /Chờ duyệt/i }).first();
                            await row.waitFor({ state: 'visible' });
                            await moveClick(page, row.getByRole('button', { name: /Duyệt/i }).first(), ctx);
                            const dlg = page.getByRole('dialog').last();
                            await dlg.waitFor({ state: 'visible' });
                            const exInput = dlg.getByRole('textbox').first();
                            if (await exInput.isVisible().catch(() => false)) {
                                await moveFill(page, exInput, 'Duyệt mẫu Demo', ctx);
                            }
                            await moveClick(page, dlg.getByRole('button', { name: /Xác nhận duyệt/i }).last(), ctx);
                            await page.getByText(/Đã duyệt phiếu trả/i).first().waitFor({ state: 'visible', timeout: 3_000 }).catch(() => {});
                        },
                    },
                ],
            },
            {
                stepIndex: 3,
                file: 'INV-024-step-04-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            await openTabAndWait(page, /Hàng Khách Trả/i, ctx);
                            const recBtn = page.locator('.ant-tabs-tabpane-active').getByRole('button', { name: /Xác nhận nhập kho/i }).first();
                            await moveClick(page, recBtn, ctx);
                            const dlg = page.getByRole('dialog').last();
                            await dlg.waitFor({ state: 'visible' });
                            await moveClick(page, dlg.getByRole('button', { name: /Xác nhận nhập kho/i }).last(), ctx);
                            await page.getByText(/Đã xác nhận nhập lại kho/i).first().waitFor({ state: 'visible', timeout: 3_000 }).catch(() => {});
                        },
                    },
                ],
            },
            {
                stepIndex: 4,
                file: 'INV-024-step-05-vi.png',
                actions: [
                    { type: 'goto', path: '/finance' },
                    { type: 'custom', fn: async ({ page, ctx }) => { await openTabAndWait(page, /Hàng Khách Trả/i, ctx); } },
                    { type: 'expect', role: 'row', name: /DEMO-S0[234]-SO/i },
                ],
            },
        ],
    },

    'INV-002': {
        route: '/materials',
        role: 'Kho',
        allowSameOriginWrite: true,
        resultHoldMs: 1500,
        result: 'Thông báo “Thêm mới thành công” xuất hiện và nguyên liệu Vải Test 01 có trong danh mục.',
        steps: [
            { stepIndex: 0, file: 'INV-002-step-01-vi.png', actions: [
                { type: 'goto', path: '/materials' },
                { type: 'click', role: 'button', name: /Thêm Mới/ },
                { type: 'wait', role: 'dialog' },
            ] },
            { stepIndex: 1, file: 'INV-002-step-02-vi.png', actions: [
                { type: 'fill', within: 'dialog', label: 'Mã VL', value: `NPL-TEST-${Date.now() % 100000}` },
                { type: 'fill', within: 'dialog', label: 'Tên Nguyên Liệu', value: 'Vải Test 01' },
                { type: 'fill', within: 'dialog', label: 'ĐVT Kho (Gốc)', value: 'm' },
            ] },
            { stepIndex: 2, file: 'INV-002-step-03-vi.png', actions: [
                { type: 'custom', fn: async ({ page }) => { await page.locator('.ant-modal-footer .ant-btn-primary').last().click(); } },
                { type: 'expect', text: 'Thêm mới thành công', exact: true },
            ] },
        ],
    },

    // CẦN S12 (PO gia công gắn PFO DEMO-S12-PFO-GC / SO DEMO-S12-SO-GC của Khách hàng Test 06, NPL chưa có phiếu xuất).
    // Mở "Xuất Kho NPL" ở tab Gia Công; dùng Admin vì /purchasing cần PURCHASE:view và nút Xuất Kho NPL cần INVENTORY:view/create.
    // Kết quả: bảng NPL cần giao hiện DEMO-S04-NPL với "Chưa có phiếu xuất kho nào". Không tạo phiếu.
    'INV-015': {
        route: '/purchasing', role: 'Admin', needsSeed: 'S12', setup: [blurSidebarSetup],
        result: 'Hộp Xuất Kho NPL của PO gia công hiện NPL cần giao, chưa có phiếu xuất.',
        steps: [
            { stepIndex: 1, file: 'INV-015-step-02-vi.webp', actions: [
                { type: 'goto', path: '/purchasing' },
                { type: 'click', role: 'tab', name: /^(Gia Công|GC)$/ },
                { type: 'fill', placeholder: /Tìm PO/, value: 'Khách hàng Test 06' },
                { type: 'click', role: 'button', name: /car/i, within: { rowText: /Khách hàng Test 06/ } },
                { type: 'expect', text: /DEMO-S04-NPL/, within: 'dialog' },
            ] },
        ],
    },
};
