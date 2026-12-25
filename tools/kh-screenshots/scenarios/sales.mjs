/**
 * Kịch bản Playwright cho nhóm bài Knowledge Hub Bán hàng (`sales.ts`).
 * Ưu tiên getByRole / getByText / getByPlaceholder / getByLabel, chỉ dùng dữ liệu giả.
 */
import { blurSidebarSetup } from '../scenario-helpers.mjs';

async function openQuoteTab(page) {
    const tab = page.getByRole('tab', { name: /Báo Giá/i });
    await tab.waitFor({ state: 'visible' });
    await tab.click();
    await page.waitForTimeout(300);
}

async function openOrderRow(page, preferText = /SO-2026-001|Khách hàng Test 01|DEMO-S02-SO/i) {
    const preferredRow = page.getByRole('row', { name: preferText }).first();
    const hasPreferred = await preferredRow.isVisible().catch(() => false);
    const row = hasPreferred
        ? preferredRow
        : page.getByRole('row').filter({ has: page.getByRole('button') }).nth(1);
    await row.waitFor({ state: 'visible' });
    await row.getByRole('button').first().click();
    await page.getByRole('dialog').last().waitFor({ state: 'visible' });
}

let sal002QuoteCode = null;

async function openQuoteEditRow(page, preferText = /Khách hàng Test 01\s+[1-9][\d,.]*\s/i) {
    const preferredRow = page.getByRole('row', { name: preferText }).filter({ has: page.getByRole('button') }).first();
    const hasPreferred = await preferredRow.isVisible().catch(() => false);
    const row = hasPreferred
        ? preferredRow
        : page.getByRole('row').filter({ has: page.getByRole('button') }).nth(1);
    await row.waitFor({ state: 'visible' });
    // Thao tác cột Báo giá: Copy(0), Link(1), Xem(2), Sửa(3)
    await row.getByRole('button').nth(3).click();
    await page.getByRole('dialog').last().waitFor({ state: 'visible' });
}

async function pickDropdownOption(page, pattern) {
    const dropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last();
    await dropdown.waitFor({ state: 'visible' });
    const item = pattern
        ? dropdown.locator('.ant-select-item-option').filter({ hasText: pattern }).first()
        : dropdown.locator('.ant-select-item-option').first();
    if (await item.isVisible().catch(() => false)) {
        await item.click();
    } else {
        await dropdown.locator('.ant-select-item-option').first().click();
    }
}

/**
 * Tạo sẵn một đơn demo mới (Khách hàng Test 01, 1 sản phẩm DEMO-TEST-SP-01) qua phiên của vai trò,
 * để bài quay có đơn sạch (chưa có phiếu giao/chứng từ) mà thao tác thật như hủy đơn.
 */
async function createFreshDemoOrder(ctx, roleName, note) {
    const session = await ctx.getSessionForRole(roleName);
    const helperCtx = await ctx.browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: session });
    try {
        const hp = await helperCtx.newPage();
        await hp.goto(new URL('/orders', ctx.base).href, { waitUntil: 'domcontentloaded' });
        await hp.waitForTimeout(1500);
        return await hp.evaluate(async orderNote => {
            const token = localStorage.getItem('token') || localStorage.getItem('access_token');
            const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
            const customers = await (await fetch('/api/customers?limit=50', { headers })).json();
            const list = Array.isArray(customers) ? customers : (customers.data ?? customers.items ?? []);
            const customer = list.find(c => c.name === 'Khách hàng Test 01');
            if (!customer) throw new Error('Không có Khách hàng Test 01');
            const res = await fetch('/api/sales', {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    customer_id: customer.id,
                    order_date: new Date().toISOString().slice(0, 10),
                    note: orderNote,
                    total_amount: 100000,
                    is_quotation: false,
                    items: [{ sku: 'DEMO-TEST-SP-01', quantity: 1, unit_price: 100000, total_price: 100000 }],
                }),
            });
            if (!res.ok) throw new Error(`Tạo đơn demo lỗi HTTP ${res.status}`);
            return (await res.json()).order_code;
        }, note);
    } finally {
        await helperCtx.close();
    }
}

export default {
    'SAL-001': {
        route: '/sales',
        role: 'Kinh Doanh',
        allowSameOriginWrite: true,
        result: 'Thông báo “Tạo báo giá thành công” xuất hiện và danh sách báo giá được cập nhật.',
        steps: [
            {
                stepIndex: 0,
                file: 'SAL-001-step-00-vi.png',
                actions: [
                    { type: 'goto', path: '/sales' },
                    { type: 'click', role: 'tab', name: /Báo Giá/i },
                ],
            },
            {
                stepIndex: 1,
                file: 'SAL-001-step-01-vi.png',
                actions: [
                    { type: 'click', role: 'button', name: /Tạo Báo Giá/i },
                    { type: 'wait', role: 'dialog' },
                ],
            },
            {
                stepIndex: 2,
                file: 'SAL-001-step-02-vi.png',
                actions: [
                    { type: 'select', within: 'dialog', role: 'combobox', search: 'Khách hàng Test 01', option: /Khách hàng Test 01/i },
                    { type: 'fill', within: 'dialog', placeholder: 'Nhập ghi chú cho khách hàng...', value: 'Báo giá Demo 01' },
                    { type: 'click', within: 'dialog', role: 'button', name: /Thêm sản phẩm/i },
                    { type: 'select', within: 'table', role: 'combobox', search: 'Sản phẩm Test 01', option: /Sản phẩm Test 01/i },
                ],
            },
            {
                stepIndex: 3,
                file: 'SAL-001-step-03-vi.png',
                actions: [
                    { type: 'click', within: 'dialog', role: 'button', name: /Lưu Thông Tin/i },
                    { type: 'expect', text: 'Tạo báo giá thành công', exact: true },
                ],
            },
        ],
    },

    'SAL-002': {
        route: '/sales',
        role: 'Kinh Doanh',
        allowSameOriginWrite: true,
        result: 'Thông báo “Đã tạo phiên bản mới” xuất hiện, sau đó lịch sử phiên bản của đúng báo giá đó hiển thị các phiên bản.',
        steps: [
            {
                stepIndex: 0,
                file: 'SAL-002-step-00-vi.png',
                actions: [
                    { type: 'goto', path: '/sales' },
                    { type: 'click', role: 'tab', name: /Báo Giá/i },
                ],
            },
            {
                stepIndex: 1,
                file: 'SAL-002-step-01-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            await openQuoteEditRow(page);
                            const title = await page.getByRole('dialog').last().innerText();
                            sal002QuoteCode = title.match(/BG-\d+-\d+/)?.[0] ?? null;
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'SAL-002-step-02-vi.png',
                actions: [
                    { type: 'click', within: 'dialog', role: 'button', name: /Tạo Version Mới/i },
                    { type: 'wait', text: /Đã tạo phiên bản mới/i },
                ],
            },
            {
                stepIndex: 3,
                file: 'SAL-002-step-03-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            await openQuoteEditRow(page, sal002QuoteCode ? new RegExp(sal002QuoteCode) : undefined);
                            const dialog = page.getByRole('dialog').last();
                            await dialog.getByRole('button', { name: /Thêm$/ }).last().click();
                            await page.getByText(/^Lịch sử$/).first().click();
                            await page.waitForTimeout(600);
                        },
                    },
                    { type: 'expect', within: 'dialog', text: /Lịch sử phiên bản/i },
                    { type: 'expect', within: 'dialog', role: 'row', name: /\d{2}\/\d{2}\/\d{4}/i },
                ],
            },
        ],
    },

    'SAL-003': {
        route: '/sales',
        role: 'Kinh Doanh',
        resultHoldMs: 300,
        result: 'Thông báo sao chép (“Copied!”) hiển thị sau khi sao chép đường dẫn Portal gửi khách.',
        steps: [
            {
                stepIndex: 0,
                file: 'SAL-003-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/sales' },
                    { type: 'click', role: 'tab', name: /Báo Giá/i },
                ],
            },
            {
                stepIndex: 1,
                file: 'SAL-003-step-02-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const targetRow = page.getByRole('row', { name: /BG-\d+-\d+\s+Khách hàng Test 01\s+[1-9][\d,.]*\s/i }).filter({ has: page.getByRole('button') }).first();
                            const linkBtn = targetRow.getByRole('button').nth(1);
                            await linkBtn.hover();
                            await page.waitForTimeout(500);
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'SAL-003-step-03-vi.png',
                settleMs: 0,
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const targetRow = page.getByRole('row', { name: /BG-\d+-\d+\s+Khách hàng Test 01\s+[1-9][\d,.]*\s/i }).filter({ has: page.getByRole('button') }).first();
                            await targetRow.getByRole('button').nth(1).click();
                        },
                    },
                    { type: 'expect', text: /Copied!|Đã copy Link Portal/i },
                ],
            },
        ],
    },

    'SAL-004': {
        route: '/portal/quote/:uuid',
        requiresLogin: false,
        setup: [
            {
                type: 'custom',
                fn: async ({ ctx }) => {
                    const session = await ctx.getSessionForRole('Kinh Doanh');
                    const helperCtx = await ctx.browser.newContext({
                        viewport: { width: 1440, height: 900 },
                        storageState: session,
                    });
                    try {
                        const hp = await helperCtx.newPage();
                        await hp.goto(new URL('/sales', ctx.base).href, { waitUntil: 'domcontentloaded' });
                        const orders = await hp.evaluate(async () => {
                            const token = localStorage.getItem('token') || localStorage.getItem('access_token');
                            const headers = token ? { Authorization: `Bearer ${token}` } : {};
                            const res = await fetch('/api/sales', { headers });
                            return res.ok ? res.json() : [];
                        });
                        const list = Array.isArray(orders) ? orders : (orders?.data ?? orders?.items ?? []);
                        const quotes = list.filter(o => o?.uuid && o?.status === 'QUOTATION' && Number(o?.total_amount) > 0);
                        const match = quotes.find(o => String(o?.customer?.name ?? o?.customer_name ?? '').includes('Test 01'))
                            || quotes[0]
                            || list.find(o => o?.uuid);
                        ctx.shared.portalPath = match?.uuid ? `/portal/quote/${match.uuid}` : null;
                    } finally {
                        await helperCtx.close();
                    }
                },
            },
        ],
        result: 'Trang Portal báo giá của khách hiển thị đầy đủ chi tiết báo giá (xem, không bấm đồng ý).',
        steps: [
            {
                stepIndex: 0,
                file: 'SAL-004-step-01-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page, ctx, settle }) => {
                            if (!ctx.shared.portalPath) throw new Error('Không tìm thấy báo giá có uuid Portal để mở.');
                            // Cổng mật khẩu của Portal không đưa vào video: ẩn trang tới khi đã mở khóa.
                            await page.addInitScript(() => {
                                const style = document.createElement('style');
                                style.id = 'kh-hide-gate';
                                style.textContent = 'html{background:#fff !important} body{opacity:0 !important}';
                                document.documentElement.appendChild(style);
                            });
                            await page.goto(new URL(ctx.shared.portalPath, ctx.base).href, { waitUntil: 'domcontentloaded' });
                            const verifyBtn = page.getByRole('button', { name: /Xác nhận truy cập/i });
                            await verifyBtn.waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {});
                            if (await verifyBtn.isVisible().catch(() => false)) {
                                await page.getByPlaceholder(/Nhập mật khẩu/i).fill('erp4u');
                                await verifyBtn.click();
                            }
                            await page.getByText('Chi Tiết Báo Giá').first().waitFor({ state: 'visible', timeout: 15_000 });
                            await page.evaluate(() => document.getElementById('kh-hide-gate')?.remove());
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'SAL-004-step-02-vi.png',
                actions: [
                    { type: 'scroll', direction: 'down' },
                    { type: 'wait', ms: 400 },
                ],
            },
            {
                stepIndex: 2,
                file: 'SAL-004-step-03-vi.png',
                actions: [
                    { type: 'click', role: 'button', name: /Thanh Toán & Lịch Sử/i, optional: true },
                    { type: 'wait', ms: 300 },
                    { type: 'expect', text: /Báo giá/i },
                ],
            },
        ],
    },

    'SAL-009': {
        resultHoldMs: 1200,
        route: '/orders',
        role: 'Kinh Doanh',
        allowSameOriginWrite: true,
        setup: [
            {
                type: 'custom',
                fn: async ({ ctx }) => {
                    ctx.shared.cancelOrderCode = await createFreshDemoOrder(ctx, 'Kinh Doanh', 'Đơn Demo 01 dùng để hủy');
                },
            },
        ],
        result: 'Thông báo “Đã hủy đơn hàng” xuất hiện cho đơn demo.',
        steps: [
            {
                stepIndex: 0,
                file: 'SAL-009-step-00-vi.png',
                actions: [
                    { type: 'goto', path: '/orders' },
                ],
            },
            {
                stepIndex: 1,
                file: 'SAL-009-step-01-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            // Đơn demo vừa tạo trong setup (sạch, chưa có phiếu giao nên hủy được).
                            const code = ctx.shared.cancelOrderCode;
                            if (!code) throw new Error('Chưa tạo được đơn demo để hủy.');
                            const search = page.getByPlaceholder('Tìm kiếm...').first();
                            await search.fill(code);
                            await search.press('Enter');
                            await page.waitForTimeout(1200);
                            const row = page.getByRole('row', { name: new RegExp(code) }).filter({ has: page.getByRole('button') }).first();
                            await row.waitFor({ state: 'visible' });
                            await row.getByRole('button').first().click();
                            await page.getByRole('dialog').last().waitFor({ state: 'visible' });
                        },
                    },
                    { type: 'click', within: 'dialog', role: 'button', name: /Thêm$/, last: true },
                    { type: 'click', text: /^Hủy Đơn$/ },
                    { type: 'wait', text: /Xác nhận hủy đơn hàng/i },
                ],
            },
            {
                stepIndex: 2,
                file: 'SAL-009-step-02-vi.png',
                actions: [
                    { type: 'fill', placeholder: /Nhập lý do hủy đơn/i, value: 'Khách hàng Test 01 tạm hoãn đặt hàng' },
                    { type: 'click', role: 'button', name: /Xác nhận Hủy/i },
                    { type: 'wait', text: /Đã hủy đơn hàng/i },
                    { type: 'expect', text: /Đã hủy đơn hàng/i },
                ],
            },
        ],
    },

    'SAL-010': {
        route: '/orders',
        role: 'Kinh Doanh',
        result: 'Tab Giao hàng của đơn hiển thị tiến độ giao hàng của đơn.',
        steps: [
            {
                stepIndex: 0,
                file: 'SAL-010-step-00-vi.png',
                actions: [{ type: 'goto', path: '/orders' }],
            },
            {
                stepIndex: 1,
                file: 'SAL-010-step-01-vi.png',
                actions: [{ type: 'wait', ms: 200 }],
            },
            {
                stepIndex: 2,
                file: 'SAL-010-step-02-vi.png',
                actions: [
                    { type: 'custom', fn: async ({ page }) => { await openOrderRow(page, /SO-2026-001|SO-2026-002/i); } },
                ],
            },
            {
                stepIndex: 3,
                file: 'SAL-010-step-03-vi.png',
                actions: [
                    { type: 'click', within: 'dialog', role: 'tab', name: /4\. Giao hàng/i },
                    { type: 'expect', within: 'dialog', text: /Giao hàng/i },
                ],
            },
        ],
    },

    'SAL-011': {
        resultHoldMs: 1200,
        route: '/orders',
        role: 'Kinh Doanh',
        allowSameOriginWrite: true,
        result: 'Task tùy chỉnh “Kiểm tra quy cách Demo 01” xuất hiện trong checklist đơn hàng.',
        steps: [
            {
                stepIndex: 0,
                file: 'SAL-011-step-00-vi.png',
                actions: [{ type: 'goto', path: '/orders' }],
            },
            {
                stepIndex: 1,
                file: 'SAL-011-step-01-vi.png',
                actions: [
                    { type: 'custom', fn: async ({ page }) => { await openOrderRow(page, /SO-2026-001/i); } },
                    { type: 'click', within: 'dialog', role: 'tab', name: /6\. Checklist|6\. CL/i },
                ],
            },
            {
                stepIndex: 2,
                file: 'SAL-011-step-02-vi.png',
                actions: [
                    { type: 'fill', within: 'dialog', placeholder: /Thêm task tùy chỉnh/i, value: 'Kiểm tra mẫu Demo 01', optional: true },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const dialog = page.getByRole('dialog').last();
                            const input = dialog.getByPlaceholder(/Thêm task tùy chỉnh/i).first();
                            if (await input.isVisible().catch(() => false)) {
                                await input.fill('Kiểm tra quy cách Demo 01');
                                await dialog.getByRole('button', { name: /Thêm$/i }).first().click();
                                await page.waitForTimeout(500);
                            }
                        },
                    },
                    { type: 'expect', within: 'dialog', text: /Kiểm tra quy cách Demo 01/i },
                ],
            },
        ],
    },

    'SAL-012': {
        route: '/orders',
        role: 'Kinh Doanh',
        result: 'Tab Lịch sử hoạt động hiển thị các hoạt động của đơn hàng.',
        steps: [
            {
                stepIndex: 0,
                file: 'SAL-012-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/orders' },
                    { type: 'custom', fn: async ({ page }) => { await openOrderRow(page, /SO-2026-001/i); } },
                    { type: 'click', within: 'dialog', role: 'tab', name: /9\. Lịch sử hoạt động|9\. LS/i },
                ],
            },
            {
                stepIndex: 1,
                file: 'SAL-012-step-02-vi.png',
                actions: [
                    { type: 'wait', ms: 300 },
                    { type: 'expect', within: 'dialog', text: /Lịch sử hoạt động/i },
                ],
            },
        ],
    },

    'SAL-013': {
        route: '/sales/pricelist',
        role: 'Admin',
        allowSameOriginWrite: true,
        result: 'Bảng giá Demo mới xuất hiện trong danh sách và cấu hình giá sản phẩm được lưu.',
        steps: [
            {
                stepIndex: 0,
                file: 'SAL-013-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/sales/pricelist' },
                    { type: 'click', role: 'button', name: /Tạo Bảng Giá Mới/i },
                    { type: 'wait', role: 'dialog' },
                    { type: 'fill', within: 'dialog', placeholder: /Giá bán lẻ/i, value: 'Bảng giá Demo Test 01' },
                ],
            },
            {
                stepIndex: 1,
                file: 'SAL-013-step-02-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page, settle }) => {
                            const dialog = page.getByRole('dialog').last();
                            const combo = dialog.getByRole('combobox').first();
                            await combo.click();
                            await page.waitForTimeout(250);
                            await pickDropdownOption(page);
                            const startDate = dialog.getByPlaceholder(/Ngày bắt đầu|Start date|Từ ngày/i).first();
                            if (await startDate.isVisible().catch(() => false)) {
                                await startDate.click();
                                await startDate.fill('20/12/2026');
                                await startDate.press('Enter');
                                const endDate = dialog.getByPlaceholder(/Ngày kết thúc|End date|Đến ngày/i).first();
                                await endDate.fill('31/12/2026');
                                await endDate.press('Enter');
                            }
                            await dialog.getByRole('button', { name: /Đồng ý|OK|Tạo|Lưu/i }).last().click();
                            await settle();
                            const configBtn = page.getByRole('button', { name: /Cấu hình giá/i }).first();
                            await configBtn.waitFor({ state: 'visible' });
                            await configBtn.click();
                            await page.getByRole('dialog').last().waitFor({ state: 'visible' });
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'SAL-013-step-03-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page, settle }) => {
                            const dialog = page.getByRole('dialog').last();
                            const prodCombo = dialog.getByRole('combobox').first();
                            await prodCombo.click();
                            await page.keyboard.type('Sản phẩm Test 01', { delay: 15 });
                            await page.waitForTimeout(300);
                            await pickDropdownOption(page, /^DEMO-TEST-SP-01 - Sản phẩm Test 01$/i);
                            const priceInput = dialog.getByPlaceholder('0').first();
                            await priceInput.fill('100000');
                            await dialog.getByRole('button', { name: /Lưu Cấu Hình/i }).click();
                            await settle();
                        },
                    },
                    { type: 'expect', text: /Bảng giá Demo Test 01/i },
                ],
            },
        ],
    },

    'SAL-015': {
        route: '/sales/promotions',
        role: 'Kinh Doanh',
        allowSameOriginWrite: true,
        result: 'Thông báo “Tạo khuyến mãi thành công” hiển thị và chương trình Demo mới nằm trong danh sách.',
        steps: [
            {
                stepIndex: 0,
                file: 'SAL-015-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/sales/promotions' },
                    { type: 'click', role: 'button', name: /Tạo Khuyến Mãi/i },
                    { type: 'wait', role: 'dialog' },
                ],
            },
            {
                stepIndex: 1,
                file: 'SAL-015-step-02-vi.png',
                actions: [
                    { type: 'fill', within: 'dialog', label: /Tên chương trình/i, value: 'Khuyến mãi Demo Test 01' },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const dialog = page.getByRole('dialog').last();
                            const valInput = dialog.getByLabel(/Giá trị giảm/i).first();
                            if (await valInput.isVisible().catch(() => false)) {
                                await valInput.fill('10');
                            }
                            const start = dialog.getByPlaceholder(/Start date|Ngày bắt đầu|Từ ngày/i).first();
                            await start.click();
                            await start.fill('21/12/2026');
                            await start.press('Enter');
                            const end = dialog.getByPlaceholder(/End date|Ngày kết thúc|Đến ngày/i).first();
                            await end.fill('31/12/2026');
                            await end.press('Enter');
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'SAL-015-step-03-vi.png',
                actions: [
                    { type: 'click', within: 'dialog', role: 'button', name: /^Tạo$|OK/i },
                    { type: 'wait', ms: 500 },
                    { type: 'expect', text: /Tạo khuyến mãi thành công|Khuyến mãi Demo Test 01/i },
                ],
            },
        ],
    },

    'SAL-018': {
        route: '/upload',
        role: 'Kinh Doanh',
        result: 'Công cụ Import hiển thị vùng kéo thả file (dừng ở bước chọn file, không tải lên).',
        steps: [
            {
                stepIndex: 0,
                file: 'SAL-018-step-00-vi.png',
                actions: [{ type: 'goto', path: '/upload' }],
            },
            {
                stepIndex: 1,
                file: 'SAL-018-step-01-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const btn = page.getByRole('button', { name: /Mở Công Cụ Import/i }).last();
                            await btn.scrollIntoViewIfNeeded();
                            await btn.click();
                            await page.getByRole('dialog').last().waitFor({ state: 'visible' });
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'SAL-018-step-02-vi.png',
                actions: [{ type: 'wait', text: /Kéo thả file vào đây/i }, { type: 'expect', text: /Kéo thả file vào đây/i }],
            },
        ],
    },

    'SAL-019': {
        resultHoldMs: 1200,
        route: '/orders',
        role: 'Kinh Doanh',
        result: 'Màn hình soạn hợp đồng hiển thị khung chọn Mẫu Hợp Đồng (demo chưa có mẫu nên dừng ở đây, không lưu).',
        steps: [
            {
                stepIndex: 0,
                file: 'SAL-019-step-00-vi.png',
                actions: [{ type: 'goto', path: '/orders' }],
            },
            {
                stepIndex: 1,
                file: 'SAL-019-step-01-vi.png',
                actions: [
                    { type: 'custom', fn: async ({ page }) => { await openOrderRow(page, /SO-2026-001/i); } },
                    { type: 'click', within: 'dialog', role: 'tab', name: /2\. Hợp đồng & Hóa đơn|2\. HĐ/i },
                ],
            },
            {
                stepIndex: 2,
                file: 'SAL-019-step-02-vi.png',
                actions: [
                    { type: 'click', within: 'dialog', role: 'button', name: /Soạn Thảo & In Hợp Đồng|Mở Hợp Đồng Đã Lưu/i },
                    { type: 'wait', role: 'dialog' },
                ],
            },
            {
                stepIndex: 3,
                file: 'SAL-019-step-03-vi.png',
                actions: [
                    { type: 'expect', within: 'dialog', text: /Mẫu Hợp Đồng/i },
                ],
            },
        ],
    },

    'SAL-020': {
        resultHoldMs: 1200,
        route: '/orders',
        role: 'Kế Toán',
        result: 'Form ghi nhận thanh toán đã nhập số tiền; dừng ở màn hình xác nhận, không bấm lưu.',
        steps: [
            {
                stepIndex: 0,
                file: 'SAL-020-step-00-vi.png',
                actions: [{ type: 'goto', path: '/orders' }],
            },
            {
                stepIndex: 1,
                file: 'SAL-020-step-01-vi.png',
                actions: [
                    { type: 'custom', fn: async ({ page }) => { await openOrderRow(page, /SO-2026-003|DEMO-S02-SO/i); } },
                    { type: 'click', within: 'dialog', role: 'tab', name: /3\. Thanh toán|3\. TT/i },
                    { type: 'click', within: 'dialog', role: 'button', name: /Thêm thanh toán|Thêm TT/i },
                ],
            },
            {
                stepIndex: 2,
                file: 'SAL-020-step-02-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const modal = page.getByRole('dialog').last();
                            const amountInput = modal.getByRole('spinbutton').first();
                            if (await amountInput.isVisible().catch(() => false)) {
                                await amountInput.fill('100000');
                            }
                        },
                    },
                ],
            },
            {
                stepIndex: 3,
                file: 'SAL-020-step-03-vi.png',
                actions: [
                    { type: 'expect', within: 'dialog', role: 'spinbutton' },
                ],
            },
        ],
    },

    'SAL-021': {
        route: '/orders',
        role: 'Kinh Doanh',
        allowSameOriginWrite: true,
        result: 'Sau khi bấm Giữ Kho, tab Giao hàng hiển thị tiến độ giao và tồn kho khả dụng của đơn (đơn demo chưa có tồn để giữ nên trạng thái vẫn “Chưa duyệt”).',
        steps: [
            {
                stepIndex: 0,
                file: 'SAL-021-step-00-vi.png',
                actions: [{ type: 'goto', path: '/orders' }],
            },
            {
                stepIndex: 1,
                file: 'SAL-021-step-01-vi.png',
                actions: [
                    { type: 'custom', fn: async ({ page }) => { await openOrderRow(page, /SO-2026-001/i); } },
                    { type: 'click', within: 'dialog', role: 'button', name: /Giữ Kho \(Book\)/i },
                    { type: 'wait', ms: 500 },
                ],
            },
            {
                stepIndex: 2,
                file: 'SAL-021-step-02-vi.png',
                actions: [
                    { type: 'click', within: 'dialog', role: 'tab', name: /4\. Giao hàng|4\. GH/i },
                    { type: 'expect', within: 'dialog', text: /Giao hàng/i },
                ],
            },
        ],
    },

    'SAL-022': {
        resultHoldMs: 300,
        route: '/orders',
        role: 'Kinh Doanh',
        allowSameOriginWrite: true,
        result: 'Thông báo “Đã tạo yêu cầu xuất kho” xuất hiện sau khi tạo phiếu xuất kho bản nháp cho đơn.',
        steps: [
            {
                stepIndex: 0,
                file: 'SAL-022-step-00-vi.png',
                actions: [{ type: 'goto', path: '/orders' }],
            },
            {
                stepIndex: 1,
                file: 'SAL-022-step-01-vi.png',
                actions: [
                    { type: 'custom', fn: async ({ page }) => { await openOrderRow(page, /SO-2026-001/i); } },
                    { type: 'click', within: 'dialog', role: 'tab', name: /4\. Giao hàng|4\. GH/i },
                    { type: 'click', within: 'dialog', role: 'button', name: /Tạo Phiếu Xuất Kho/i, nth: 0 },
                ],
            },
            {
                stepIndex: 2,
                file: 'SAL-022-step-02-vi.png',
                actions: [
                    { type: 'select', within: 'dialog', text: 'Chính thức (Xuất kho)', exact: true, option: /Bản nháp/i },
                ],
            },
            {
                stepIndex: 3,
                file: 'SAL-022-step-03-vi.png',
                settleMs: 0,
                actions: [
                    { type: 'click', within: 'dialog', role: 'button', name: /^Đồng ý$/i },
                    { type: 'expect', text: /Đã tạo yêu cầu xuất kho/i },
                ],
            },
        ],
    },

    'SAL-025': {
        route: '/sales/strategy',
        role: 'Kinh Doanh',
        result: 'Màn hình Chiến lược bán hàng hiển thị các chỉ số và biểu đồ chính.',
        steps: [
            {
                stepIndex: 0,
                file: 'SAL-025-step-01-vi.png',
                actions: [{ type: 'goto', path: '/sales/strategy' }],
            },
            {
                stepIndex: 1,
                file: 'SAL-025-step-02-vi.png',
                actions: [{ type: 'scroll', direction: 'down' }, { type: 'expect', role: 'main' }],
            },
        ],
    },

    'SAL-026': {
        route: '/sales/bod',
        role: 'Kinh Doanh',
        result: 'Dashboard BOD hiển thị số liệu tổng hợp sau khi làm mới.',
        steps: [
            {
                stepIndex: 0,
                file: 'SAL-026-step-01-vi.webp',
                actions: [
                    { type: 'goto', path: '/sales/bod' },
                    { type: 'click', role: 'button', name: /Làm mới/i },
                ],
            },
            {
                stepIndex: 1,
                file: 'SAL-026-step-02-vi.webp',
                actions: [{ type: 'scroll', direction: 'down' }, { type: 'expect', role: 'main' }],
            },
        ],
    },

    'SAL-027': {
        route: '/sales/bod-follow-up',
        role: 'Kinh Doanh',
        result: 'Bảng theo dõi đơn hàng được lọc theo từ khóa “Khách hàng” và hiển thị kết quả.',
        steps: [
            {
                stepIndex: 0,
                file: 'SAL-027-step-01-vi.webp',
                actions: [
                    { type: 'goto', path: '/sales/bod-follow-up' },
                    { type: 'click', role: 'tab', name: /Tab Lead/i, optional: true },
                ],
            },
            {
                stepIndex: 1,
                file: 'SAL-027-step-02-vi.webp',
                actions: [
                    { type: 'click', role: 'tab', name: /Đơn Hàng \(Đang SX\)/i, optional: true },
                    { type: 'fill', placeholder: /Tìm mã, tên khách/i, value: 'Khách hàng', optional: true },
                    { type: 'expect', role: 'table' },
                ],
            },
        ],
    },

    'SAL-005': {
        route: '/sales',
        role: 'Kinh Doanh',
        allowSameOriginWrite: true,
        resultHoldMs: 1500,
        result: 'Thông báo “Đã chốt báo giá!” xuất hiện sau khi chốt một báo giá của Khách hàng Test 01.',
        steps: [
            { stepIndex: 0, file: 'SAL-005-step-01-vi.png', actions: [
                { type: 'goto', path: '/sales' },
                { type: 'click', role: 'tab', name: /Báo Giá/i },
                { type: 'custom', fn: async ({ page }) => {
                    const rows = page.getByRole('row').filter({ has: page.locator('button .anticon-check') });
                    const row = rows.filter({ hasText: 'Khách hàng Test 01' }).first();
                    const target = (await row.isVisible().catch(() => false)) ? row : rows.first();
                    await target.locator('button:has(.anticon-check)').first().hover();
                    await target.locator('button:has(.anticon-check)').first().click();
                } },
                { type: 'wait', text: 'Xác nhận chốt đơn?' },
            ] },
            { stepIndex: 1, file: 'SAL-005-step-02-vi.png', actions: [
                { type: 'custom', fn: async ({ page }) => { await page.locator('.ant-popconfirm .ant-btn-primary, .ant-popover .ant-btn-primary').last().click(); } },
                { type: 'expect', text: 'Đã chốt báo giá!', exact: true },
            ] },
        ],
    },

    'SAL-006': {
        route: '/orders',
        role: 'Kinh Doanh',
        allowSameOriginWrite: true,
        resultHoldMs: 1500,
        result: 'Thông báo “Tạo đơn hàng thành công” xuất hiện và đơn mới ở trạng thái Mới trong danh sách.',
        steps: [
            { stepIndex: 0, file: 'SAL-006-step-01-vi.png', actions: [
                { type: 'goto', path: '/orders' },
                { type: 'click', role: 'button', name: /Tạo Đơn Mới/i },
                { type: 'wait', role: 'dialog' },
            ] },
            { stepIndex: 1, file: 'SAL-006-step-02-vi.png', actions: [
                { type: 'select', within: 'dialog', role: 'combobox', search: 'Khách hàng Test 01', option: /Khách hàng Test 01/i },
                { type: 'click', within: 'dialog', role: 'button', name: /Thêm sản phẩm/i },
                { type: 'select', within: 'table', role: 'combobox', search: 'Sản phẩm Test 01', option: /Sản phẩm Test 01/i },
            ] },
            { stepIndex: 2, file: 'SAL-006-step-03-vi.png', actions: [
                { type: 'click', within: 'dialog', role: 'button', name: /Lưu Thông Tin/i },
                { type: 'expect', text: 'Tạo đơn hàng thành công', exact: true },
            ] },
        ],
    },

    'SAL-007': {
        route: '/orders',
        role: 'Kinh Doanh',
        allowSameOriginWrite: true,
        resultHoldMs: 1500,
        setup: [{ type: 'custom', fn: async ({ ctx }) => { ctx.shared.editOrderCode = await createFreshDemoOrder(ctx, 'Kinh Doanh', 'Đơn Demo 01 dùng để sửa'); } }],
        result: 'Thông báo “Cập nhật thành công” xuất hiện sau khi sửa số lượng dòng sản phẩm của đơn Demo.',
        steps: [
            { stepIndex: 0, file: 'SAL-007-step-01-vi.png', actions: [
                { type: 'goto', path: '/orders' },
                { type: 'custom', fn: async ({ page, ctx }) => {
                    const code = ctx.shared.editOrderCode;
                    if (!code) throw new Error('Chưa tạo được đơn demo để sửa.');
                    const search = page.getByPlaceholder('Tìm kiếm...').first();
                    await search.fill(code);
                    await search.press('Enter');
                    await page.waitForTimeout(1200);
                    await openOrderRow(page, new RegExp(code));
                } },
            ] },
            { stepIndex: 1, file: 'SAL-007-step-02-vi.png', actions: [
                { type: 'click', within: 'dialog', role: 'row', name: /DEMO-TEST-SP-01|Sản phẩm Test 01/, optional: true },
                { type: 'custom', fn: async ({ page }) => {
                    const qty = page.getByRole('dialog').last().locator('.ant-table-tbody tr').filter({ hasText: /SP-01|Sản phẩm Test 01/ }).first().getByRole('spinbutton').nth(1);
                    await qty.waitFor({ state: 'visible' });
                    await qty.click();
                    await qty.fill('2');
                    await qty.press('Tab');
                } },
            ] },
            { stepIndex: 2, file: 'SAL-007-step-03-vi.png', actions: [
                { type: 'click', within: 'dialog', role: 'button', name: /Lưu Thông Tin/i },
                { type: 'expect', text: 'Cập nhật thành công', exact: true },
            ] },
        ],
    },

    'SAL-008': {
        route: '/orders',
        role: 'Kinh Doanh',
        allowSameOriginWrite: true,
        result: 'Tiêu đề đơn hiển thị nhãn “Đã xác nhận” kèm người xác nhận và thời điểm (nếu đơn chưa xác nhận, bước Xác nhận đơn được thực hiện trước).',
        steps: [
            {
                stepIndex: 0,
                file: 'SAL-008-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/orders' },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            // Đơn seed nằm ở trang sau của danh sách: tìm theo mã trước khi mở.
                            const search = page.getByPlaceholder('Tìm kiếm...').first();
                            await search.fill('DEMO-S11-SO');
                            await search.press('Enter');
                            await page.waitForTimeout(1200);
                            await openOrderRow(page, /DEMO-S11-SO/i);
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'SAL-008-step-02-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const dialog = page.getByRole('dialog').last();
                            const btn = dialog.getByRole('button', { name: /Xác nhận đơn/i }).first();
                            if (await btn.isVisible().catch(() => false)) {
                                await btn.click();
                                await page.getByRole('button', { name: /^Xác nhận$/i }).last().click().catch(() => {});
                                await page.waitForTimeout(400);
                            }
                        },
                    },
                    { type: 'expect', text: /Đã xác nhận|thành công/i },
                ],
            },
        ],
    },

    'SAL-017': {
        route: '/sales/strategy',
        role: 'Kinh Doanh',
        allowSameOriginWrite: true,
        resultHoldMs: 300,
        result: 'Thông báo “Đã lưu chỉ tiêu bán hàng” xuất hiện sau khi lưu chỉ tiêu tháng cho Nhân viên Demo 01.',
        steps: [
            {
                stepIndex: 0,
                file: 'SAL-017-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/sales/strategy' },
                    { type: 'click', role: 'button', name: /Nhập chỉ tiêu bán hàng/i },
                    { type: 'wait', role: 'dialog' },
                ],
            },
            {
                stepIndex: 1,
                file: 'SAL-017-step-02-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const dialog = page.getByRole('dialog').last();
                            const empCombo = dialog.getByRole('combobox').first();
                            await empCombo.click();
                            await page.waitForTimeout(250);
                            await pickDropdownOption(page, /Nhân viên Demo 01/i);
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'SAL-017-step-03-vi.png',
                settleMs: 0,
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const dialog = page.getByRole('dialog').last();
                            await dialog.getByLabel(/Doanh số/i).fill('50000000');
                            await dialog.getByLabel(/Khách hàng tiềm năng mới/i).fill('20');
                            await dialog.getByLabel(/Hoạt động/i).fill('40');
                            await dialog.getByRole('button', { name: /Lưu chỉ tiêu/i }).click();
                        },
                    },
                    { type: 'expect', text: /Đã lưu chỉ tiêu bán hàng/i },
                ],
            },
        ],
    },

    // Thanh toán POS (v0.31.14): thêm hàng, chiết khấu tay, thanh toán, kết thúc ở hộp "In Hóa Đơn Bán Lẻ" hiển thị bill mẫu mới (iframe).
    'SAL-016': {
        route: '/sales/pos', role: 'Kinh Doanh', allowSameOriginWrite: true, setup: [blurSidebarSetup],
        result: 'Hộp “In Hóa Đơn Bán Lẻ” hiển thị khung xem trước bill POS mẫu mới sau khi thanh toán.',
        steps: [
            { stepIndex: 0, file: 'SAL-016-step-01-vi.webp', actions: [
                { type: 'goto', path: '/sales/pos' },
                { type: 'wait', placeholder: /Tìm sản phẩm/ },
                {
                    // Sau reset/deploy có thể chưa có ca thu ngân: mở ca với giá trị mặc định (QUAY-01, 0đ).
                    type: 'custom',
                    fn: async ({ page }) => {
                        const openShift = page.getByRole('button', { name: /Mở ca$/ }).first();
                        const needShift = await page.getByText(/Chưa có ca thu ngân đang mở/).first()
                            .waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false);
                        if (!needShift) return;
                        await openShift.click();
                        const dialog = page.getByRole('dialog', { name: /Mở ca thu ngân POS/ });
                        await dialog.waitFor({ state: 'visible' });
                        await dialog.getByRole('button', { name: /Xác nhận mở ca/ }).click();
                        await dialog.waitFor({ state: 'hidden' });
                    },
                },
            ] },
            { stepIndex: 1, file: 'SAL-016-step-02-vi.webp', actions: [
                { type: 'fill', placeholder: /Tìm sản phẩm/, value: 'Sản phẩm Test 01' },
                { type: 'click', role: 'button', name: /Thêm$/ },
                { type: 'fill', placeholder: /Tìm sản phẩm/, value: 'Sản phẩm Test 02' },
                { type: 'click', role: 'button', name: /Thêm$/ },
                { type: 'fill', placeholder: /Chiết khấu thêm/, value: '5' },
                { type: 'expect', text: /Sản phẩm Test 02/ },
            ] },
            { stepIndex: 2, file: 'SAL-016-step-03-vi.webp', actions: [
                { type: 'click', role: 'button', name: /Thanh Toán/i },
                { type: 'wait', role: 'dialog', name: /In Hóa Đơn Bán Lẻ/ },
                { type: 'expect', within: 'dialog', title: 'Xem trước bill POS' },
                {
                    type: 'custom',
                    fn: async ({ page }) => {
                        const modal = page.getByRole('dialog').last();
                        const frameBody = modal.frameLocator('iframe[title="Xem trước bill POS"]').locator('body');
                        await frameBody.waitFor({ state: 'visible' });
                    },
                },
            ] },
        ],
    },
    // CẦN S12 (khách "Khách hàng Test Nội bộ" + SP có tồn). Không có kết quả nhìn thấy sau thanh toán vì công cụ
    // chặn thanh toán: video kết thúc ở bước chọn khách nội bộ và có sản phẩm trong giỏ.
    'internal-sales': {
        route: '/sales/pos', role: 'Kinh Doanh', needsSeed: 'S12', setup: [blurSidebarSetup],
        result: 'Giỏ POS gắn khách Khách hàng Test Nội bộ và có sản phẩm; dừng trước Thanh toán.',
        steps: [
            { stepIndex: 1, actions: [
                { type: 'goto', path: '/sales/pos' },
                { type: 'fill', placeholder: /Tìm sản phẩm/, value: 'DEMO-S12-SP-01' },
                { type: 'click', role: 'button', name: /Thêm$/ },
            ] },
            { stepIndex: 2, actions: [
                { type: 'select', role: 'combobox', nth: 1, option: /Khách hàng Test Nội bộ/ },
                { type: 'expect', text: /Khách hàng Test Nội bộ/ },
            ] },
        ],
    },
    // CẦN S12 (DEMO-S12-SO-TT có một phiếu thu nháp). Mở tab Thanh toán; kết quả là dòng "Nháp (Chờ TT)" kèm nút in DNTT.
    // PDF in không nằm trong video (công cụ chỉ ghi màn hình), nên kết thúc ở dòng nháp.
    'sales-payment-request-guide': {
        route: '/orders', role: 'Kế Toán', needsSeed: 'S12', setup: [blurSidebarSetup],
        result: 'Tab Thanh toán của DEMO-S12-SO-TT có đợt thu Nháp (Chờ TT) sẵn sàng để in DNTT.',
        steps: [
            { stepIndex: 1, actions: [
                { type: 'goto', path: '/orders' },
                { type: 'fill', placeholder: 'Tìm kiếm...', value: 'DEMO-S12-SO-TT' },
                { type: 'click', within: { rowText: /DEMO-S12-SO-TT/ }, role: 'button' },
                { type: 'click', role: 'tab', name: /3\. (Thanh toán|TT)/, within: 'dialog' },
                { type: 'expect', text: /Nháp \(Chờ TT\)/, within: 'dialog' },
            ] },
        ],
    },
};
