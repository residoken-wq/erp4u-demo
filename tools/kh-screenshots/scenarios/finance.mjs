/**
 * Kịch bản Playwright cho nhóm bài Knowledge Hub Tài chính (`finance.ts`).
 * Chỉ dùng dữ liệu giả của tenant demo; các thao tác gửi ra ngoài / xóa dừng ở hộp xác nhận.
 * Sidebar được làm mờ bằng CSS trước khi chụp.
 */

import { executeAction } from '../scenarios.mjs';
import { boxCenter } from '../cursor-overlay.mjs';

async function blurSidebar({ page }) {
    await page.addInitScript(() => {
        const add = () => {
            if (document.getElementById('kh-blur')) return;
            const style = document.createElement('style');
            style.id = 'kh-blur';
            style.textContent = '.ant-layout-sider, .ant-layout-sider * { filter: blur(5px) !important; }';
            document.head?.appendChild(style);
        };
        document.addEventListener('DOMContentLoaded', add);
        add();
    });
}

/**
 * Bảo đảm đơn demo có sẵn một đợt thanh toán NHÁP (yêu cầu thu, chưa có tiền vào quỹ) để bài quay
 * có dữ liệu "Nháp (Chờ TT)". Không duyệt thu, không xác nhận đã thu tiền.
 */
async function ensureDraftPayment({ ctx }, orderCode = 'SO-2026-002', customerName = 'Công ty Khách hàng Mẫu B') {
    const session = await ctx.getSessionForRole('Kế Toán');
    const helperCtx = await ctx.browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: session });
    try {
        const hp = await helperCtx.newPage();
        await hp.goto(new URL('/orders', ctx.base).href, { waitUntil: 'domcontentloaded' });
        await hp.waitForTimeout(1500);
        await hp.evaluate(async ([code, customer]) => {
            const token = localStorage.getItem('token') || localStorage.getItem('access_token');
            const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
            const hist = await (await fetch(`/api/sales/${code}/payment-history`, { headers })).json();
            const list = Array.isArray(hist) ? hist : (hist.data ?? hist.items ?? []);
            if (list.some(p => p.status === 'DRAFT')) return;
            const accounts = await (await fetch('/api/lookups/cash-accounts', { headers })).json();
            const acc = (Array.isArray(accounts) ? accounts : accounts.data ?? []).find(a => a.name === 'Quỹ tiền mặt Test');
            if (!acc) throw new Error('Không có quỹ Quỹ tiền mặt Test');
            const res = await fetch('/api/finance/payment', {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    type: 'INCOME', amount: 100000, refCode: code, note: '[THANH TOÁN] Demo 01',
                    customerName: customer, date: new Date().toISOString().slice(0, 10),
                    attachments: [], status: 'DRAFT', cash_account_id: acc.id,
                    client_request_id: `kh-fin016-${Date.now()}`,
                }),
            });
            if (!res.ok) throw new Error(`Tạo thanh toán nháp lỗi HTTP ${res.status}`);
        }, [orderCode, customerName]);
    } finally {
        await helperCtx.close();
    }
}

/**
 * Tạo đơn demo mới và một đợt thanh toán NHÁP (chờ kế toán xác nhận) để FIN-006 thao tác xác nhận thu thật
 * và chạy lại nhiều lần không hỏng.
 */
async function ensureFreshOrderWithDraftPayment({ ctx }) {
    const session = await ctx.getSessionForRole('Kế Toán');
    const helperCtx = await ctx.browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: session });
    try {
        const hp = await helperCtx.newPage();
        await hp.goto(new URL('/orders', ctx.base).href, { waitUntil: 'domcontentloaded' });
        await hp.waitForTimeout(1200);
        const orderCode = await hp.evaluate(async () => {
            const token = localStorage.getItem('token') || localStorage.getItem('access_token');
            const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
            const custRes = await (await fetch('/api/customers?limit=50', { headers })).json();
            const custs = Array.isArray(custRes) ? custRes : (custRes.data ?? custRes.items ?? []);
            const customer = custs.find(c => c.name === 'Khách hàng Test 01') || custs[0];
            if (!customer) throw new Error('Không tìm thấy Khách hàng Test 01');
            const prodRes = await (await fetch('/api/products?limit=50', { headers })).json();
            const prods = Array.isArray(prodRes) ? prodRes : (prodRes.data ?? prodRes.items ?? []);
            const prod = prods.find(p => p.sku === 'DEMO-TEST-SP-01' || p.name === 'Sản phẩm Test 01') || prods[0];
            if (!prod) throw new Error('Không tìm thấy Sản phẩm Test 01');
            const accRes = await (await fetch('/api/lookups/cash-accounts', { headers })).json();
            const accs = Array.isArray(accRes) ? accRes : (accRes.data ?? []);
            const acc = accs.find(a => a.name === 'Quỹ tiền mặt Test')
                || accs.find(a => a.is_active !== false && !a.is_system && a.type !== 'UNCLASSIFIED');
            if (!acc) throw new Error('Không tìm thấy quỹ/tài khoản nhận tiền');
            const today = new Date().toISOString().slice(0, 10);
            const soRes = await fetch('/api/sales', {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    customer_id: customer.id,
                    order_date: today,
                    note: `Đơn mẫu thu tiền ${Date.now().toString(36).toUpperCase()}`,
                    total_amount: 100000,
                    is_quotation: false,
                    items: [{ sku: prod.sku, quantity: 1, unit_price: 100000, total_price: 100000 }],
                }),
            });
            if (!soRes.ok) throw new Error(`Tạo đơn demo lỗi HTTP ${soRes.status}`);
            const so = await soRes.json();
            const payRes = await fetch('/api/finance/payment', {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    type: 'INCOME',
                    amount: 100000,
                    refCode: so.order_code,
                    note: '[THANH TOÁN] Thu tiền đơn đầu tiên Demo',
                    customerName: customer.name,
                    date: today,
                    attachments: [],
                    status: 'DRAFT',
                    cash_account_id: acc.id,
                    client_request_id: `kh-fin006-${Date.now()}`,
                }),
            });
            if (!payRes.ok) throw new Error(`Tạo thanh toán nháp lỗi HTTP ${payRes.status}`);
            return so.order_code;
        });
        ctx.shared.fin006OrderCode = orderCode;
    } finally {
        await helperCtx.close();
    }
}

/**
 * Bảo đảm tenant đã cấu hình ngày chuyển đổi số dư đầu kỳ và tạo một khách hàng giả mới
 * chưa có công nợ đầu kỳ / đơn hàng trùng để FIN-023 chạy lại nhiều lần không lỗi.
 */
async function ensureOpeningBalanceContext({ ctx }) {
    const session = await ctx.getSessionForRole('Admin');
    const helperCtx = await ctx.browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: session });
    try {
        const hp = await helperCtx.newPage();
        await hp.goto(new URL('/finance', ctx.base).href, { waitUntil: 'domcontentloaded' });
        await hp.waitForTimeout(1000);
        const customerName = await hp.evaluate(async () => {
            const token = localStorage.getItem('token') || localStorage.getItem('access_token');
            const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
            const convRes = await (await fetch('/api/customer-debts/conversion-date', { headers })).json();
            if (!convRes?.date) {
                const today = new Date().toISOString().slice(0, 10);
                const setRes = await fetch('/api/customer-debts/conversion-date', {
                    method: 'PUT',
                    headers,
                    body: JSON.stringify({ date: today }),
                });
                if (!setRes.ok) throw new Error(`Cấu hình ngày chuyển đổi lỗi HTTP ${setRes.status}`);
            }
            const suffix = Date.now().toString(36).toUpperCase().slice(-5);
            const name = `Khách hàng Test CNĐK ${suffix}`;
            const custRes = await fetch('/api/customers', {
                method: 'POST',
                headers,
                body: JSON.stringify({ name, type: 'CUSTOMER' }),
            });
            if (!custRes.ok) throw new Error(`Tạo khách hàng mẫu lỗi HTTP ${custRes.status}`);
            return name;
        });
        ctx.shared.openingCustomerName = customerName;
    } finally {
        await helperCtx.close();
    }
}

const setup = [{ type: 'custom', fn: blurSidebar }];
const custom = fn => ({ type: 'custom', fn: ({ page }) => fn(page) });
const step = (stepIndex, file, ...actions) => ({ stepIndex, file, actions });
const tab = key => ({ type: 'goto', path: `/finance?tab=${key}` });
const expect = text => ({ type: 'expect', text, exact: true });
const click = (name, within) => ({ type: 'click', role: 'button', name, within });
const fill = (label, value) => ({ type: 'fill', within: 'dialog', label, value });
const reveal = text => custom(page => page.getByText(text).first().scrollIntoViewIfNeeded());

const payments = (code = 'DEMO-S06-SO') => [
    { type: 'goto', path: '/orders' },
    { type: 'fill', placeholder: 'Tìm mã đơn, khách hàng...', value: code },
    click(undefined, { rowText: new RegExp(code, 'i') }),
    { type: 'click', role: 'tab', name: /^(Thanh toán|TT)$/i, within: 'dialog' },
    { type: 'wait', text: /Lịch sử thanh toán/i, within: 'dialog' },
];

// Không gửi /finance/payment, kể cả khi tạo nháp.
const preparePayment = amount => [
    click(/Tạo thanh toán/i, 'dialog'),
    { type: 'wait', text: 'Thêm Đợt Thanh Toán', within: 'dialog' },
    { type: 'fill', within: 'dialog', role: 'spinbutton', value: String(amount) },
];
const choose = text => ({ type: 'click', within: 'dialog', text, exact: true });
const checked = name => custom(page => page.getByRole('dialog').last()
    .getByRole('radio', { name, checked: true }).waitFor({ state: 'attached' }));

export default {
    'FIN-001': {
        route: '/finance', role: 'Kế Toán', setup, allowSameOriginWrite: true,
        result: 'Hệ thống xác nhận đã thêm danh mục Vận chuyển Test 01.',
        steps: [
            step(1, 'FIN-001-step-02-vi.webp', tab('CATEGORIES'),
                { type: 'fill', label: 'Tên danh mục', value: 'Vận chuyển Test 01' }),
            step(2, 'FIN-001-step-03-vi.webp', click(/Thêm Danh mục/), expect('Đã thêm danh mục mới')),
        ],
    },
    'FIN-006': {
        route: '/orders', role: 'Kế Toán', allowSameOriginWrite: true,
        setup: [...setup, { type: 'custom', fn: ensureFreshOrderWithDraftPayment }],
        result: 'Kế toán xác nhận đã nhận tiền đợt thu của đơn hàng, trạng thái chuyển sang Đã ghi sổ.',
        steps: [
            step(2, 'FIN-006-step-02-vi.webp',
                { type: 'goto', path: '/orders' },
                {
                    type: 'custom',
                    fn: async ({ page, ctx }) => {
                        const code = ctx.shared.fin006OrderCode;
                        await executeAction(page, { type: 'fill', placeholder: 'Tìm mã đơn, khách hàng...', value: code }, ctx);
                        await page.waitForTimeout(500);
                        await executeAction(page, { type: 'click', role: 'button', within: { rowText: new RegExp(code, 'i') } }, ctx);
                    },
                },
                { type: 'click', role: 'tab', name: /^(Thanh toán|TT)$/i, within: 'dialog' },
                { type: 'wait', text: 'Chờ kế toán xác nhận', within: 'dialog' }),
            step(3, 'FIN-006-step-03-vi.webp',
                { type: 'click', within: 'dialog', role: 'button', name: 'Đã nhận tiền', exact: true },
                { type: 'wait', within: 'dialog', text: /Phiếu #/ },
                { type: 'click', within: 'dialog', role: 'button', name: 'Xác nhận', exact: true },
                { type: 'wait', text: 'Đã ghi nhận khoản thu' },
                { type: 'expect', within: 'dialog', text: 'Đã ghi sổ', exact: true }),
        ],
    },
    'FIN-009': {
        route: '/orders', role: 'Kế Toán', setup,
        result: 'Lịch sử thu và số tiền còn lại của đơn bán hiện trong thẻ Thanh toán.',
        steps: [
            step(2, 'FIN-009-step-02-vi.webp', ...payments('SO-2026-002'),
                { type: 'wait', role: 'columnheader', name: 'Ngày TT', within: 'dialog' },
                { type: 'expect', text: 'Còn phải thu', exact: true, within: 'dialog' }),
        ],
    },
    'FIN-008': {
        route: '/finance', role: 'Kế Toán', setup,
        result: 'Hiển thị hai bảng công nợ phải thu và phải trả.',
        steps: [
            step(1, 'FIN-008-step-02-vi.webp', tab('CASHFLOW'), reveal('Công nợ phải thu'),
                reveal('Công nợ phải trả'), { type: 'expect', text: /Công nợ phải trả/ }),
        ],
    },
    'FIN-011': {
        route: '/orders', role: 'Kế Toán', setup,
        result: 'Hiển thị số tiền dư với lựa chọn Hoàn tiền mặt, chưa hoàn tiền.',
        steps: [
            step(1, 'FIN-011-step-02-vi.webp', ...payments(), ...preparePayment(5000000)),
            step(2, 'FIN-011-step-03-vi.webp', choose('Hoàn tiền mặt'), checked('Hoàn tiền mặt'),
                { type: 'expect', within: 'dialog', text: /Số tiền dư:/ }),
        ],
    },
    'FIN-003': {
        route: '/finance', role: 'Kế Toán', setup, allowSameOriginWrite: true, resultHoldMs: 1500,
        result: 'Thông báo “Đã lưu giao dịch” xuất hiện và phiếu thu của Khách lẻ Demo 01 có trong danh sách Thu.',
        steps: [
            step(0, 'FIN-003-step-01-vi.webp', tab('INCOME'), click(/Tạo Phiếu Thu/),
                { type: 'wait', text: /Lập Phiếu Thu/, within: 'dialog' }),
            step(1, 'FIN-003-step-02-vi.webp',
                { type: 'click', within: 'dialog', label: 'Khách lẻ / Vãng lai' },
                { type: 'fill', within: 'dialog', placeholder: 'Nhập tên khách...', value: 'Khách lẻ Demo 01' }),
            step(2, 'FIN-003-step-03-vi.webp',
                { type: 'fill', within: 'dialog', role: 'spinbutton', name: /Số tiền/, value: '100000' },
                custom(async page => {
                    const form = page.getByRole('dialog').last();
                    await form.locator('.ant-select').filter({ hasText: 'Chọn danh mục' }).first().click({ force: true });
                    await page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option').first().click();
                }),
                { type: 'fill', within: 'dialog', label: 'Diễn giải / Lý do', value: 'Thu Demo 01' },
                click('Lưu Phiếu', 'dialog'), expect('Đã lưu giao dịch')),
        ],
    },
    'FIN-015': {
        route: '/finance', role: 'Kế Toán', setup, allowSameOriginWrite: true,
        result: 'Phiếu thu tiền mặt DEMO-S06 đã hạch toán: cột Hạch Toán chuyển sang “Đã HT” kèm số chứng từ Demo.',
        steps: [
            // Phiếu thu đã duyệt không còn sửa danh mục/diễn giải (hệ thống yêu cầu bút toán điều chỉnh),
            // nên bước 1 chuẩn bị danh mục thu rồi mở lại phiếu thu seed; bước 2 hạch toán thật.
            step(1, 'FIN-015-step-02-vi.webp', tab('CATEGORIES'),
                { type: 'fill', label: 'Tên danh mục', value: 'Thu Demo 01' },
                custom(page => page.locator('label').filter({ has: page.locator('input[value="INCOME"]') }).click()),
                click(/Thêm Danh mục/), expect('Đã thêm danh mục mới'), tab('INCOME'),
                { type: 'expect', role: 'row', name: /Phiếu thu Test/ }),
            step(2, 'FIN-015-step-03-vi.webp',
                { type: 'click', role: 'button', name: /Hạch toán/, within: { rowText: /Phiếu thu Test/ } },
                fill('Số Hóa Đơn VAT / Chứng Từ', 'DEMO-FIN-015'), click('Lưu Hạch Toán', 'dialog'),
                { type: 'expect', within: { rowText: /Phiếu thu Test/ }, text: 'Đã HT', exact: true }),
        ],
    },
    'FIN-016': {
        route: '/orders', role: 'Kế Toán', setup: [...setup, { type: 'custom', fn: ensureDraftPayment }],
        result: 'Hộp xác nhận xóa phiếu thu nháp hiện mã phiếu và số tiền.',
        steps: [
            step(1, 'FIN-016-step-02-vi.webp', ...payments('SO-2026-002'),
                { type: 'wait', within: 'dialog', text: 'Chờ kế toán xác nhận' }),
            step(2, 'FIN-016-step-03-vi.webp',
                { type: 'click', within: { rowText: /Chờ kế toán xác nhận/ }, role: 'img', name: 'delete' },
                { type: 'expect', text: /Xóa phiếu thu nháp .* với số tiền/ }),
        ],
    },
    'FIN-017': {
        route: '/finance', role: 'Kế Toán', setup,
        result: 'Biểu đồ dòng tiền hiển thị kỳ 14 ngày.',
        steps: [
            step(1, 'FIN-017-step-02-vi.webp', tab('CASHFLOW')),
            step(2, 'FIN-017-step-03-vi.webp', { type: 'click', text: '14 ngày', exact: true },
                custom(async page => {
                    await page.locator('.ant-spin-spinning:visible').first().waitFor({ state: 'hidden' });
                    await page.locator('.ant-card').filter({ has: page.locator('.ant-segmented-item-selected', { hasText: '14 ngày' }) })
                        .last().locator('canvas').first().waitFor();
                }),
                expect('Biểu đồ dòng tiền')),
        ],
    },
    'FIN-018': {
        route: '/inventory/deliveries', role: 'Kế Toán', setup,
        result: 'Danh sách vận đơn có cột Cước Phí & COD, sau đó màn Tài chính hiển thị thẻ Cước Vận Chuyển / Chờ Duyệt Chi cùng bảng phiếu thu (không lập phiếu chi trong bài).',
        steps: [
            step(1, 'FIN-018-step-02-vi.webp', { type: 'goto', path: '/inventory/deliveries' },
                { type: 'wait', role: 'row', name: /DEMO-S06/ }),
            step(2, 'FIN-018-step-03-vi.webp', tab('INCOME'),
                { type: 'expect', text: /Cước Vận Chuyển/ },
                { type: 'expect', role: 'row', name: /PT-\d+/ }),
        ],
    },
    'FIN-021': {
        route: '/finance', role: 'Kế Toán', setup,
        result: 'Báo cáo năm hiển thị biểu đồ thu chi theo tháng.',
        steps: [
            step(1, 'FIN-021-step-02-vi.webp', tab('REPORT'), { type: 'click', text: 'Năm', exact: true }),
            step(2, 'FIN-021-step-03-vi.webp', reveal('Biểu đồ Thu / Chi theo Tháng'), expect('Biểu đồ Thu / Chi theo Tháng')),
        ],
    },
    'FIN-002': {
        route: '/finance', role: 'Kế Toán', allowSameOriginWrite: true, resultHoldMs: 1500,
        setup: [
            ...setup,
            {
                type: 'custom',
                fn: async ({ ctx }) => {
                    const suffix = Date.now().toString(36).toUpperCase().slice(-5);
                    ctx.shared.cashCode = `QUY_TEST_${suffix}`;
                    ctx.shared.cashName = `Quỹ tiền mặt Test ${suffix}`;
                },
            },
        ],
        result: 'Quỹ mới được tạo thành công và sổ quỹ hiển thị số dư cuối kỳ của quỹ vừa tạo.',
        steps: [
            step(0, 'FIN-002-step-01-vi.webp', tab('CASH_ACCOUNTS'),
                click(/Thêm Quỹ \/ Tài khoản/),
                { type: 'wait', role: 'dialog' },
                {
                    type: 'custom',
                    fn: async ({ page, ctx }) => {
                        await executeAction(page, { type: 'fill', within: 'dialog', label: 'Mã tài khoản', exact: true, value: ctx.shared.cashCode }, ctx);
                        await executeAction(page, { type: 'fill', within: 'dialog', label: 'Tên hiển thị', exact: true, value: ctx.shared.cashName }, ctx);
                    },
                },
                { type: 'fill', within: 'dialog', label: /Số dư ban đầu/, value: '1000000' },
                { type: 'click', within: 'dialog', role: 'button', name: 'Tạo Quỹ / Tài khoản', exact: true },
                { type: 'wait', text: 'Đã thêm quỹ / tài khoản mới', exact: true }),
            step(1, 'FIN-002-step-02-vi.webp', tab('LEDGER'),
                {
                    type: 'custom',
                    fn: async ({ page, ctx }) => {
                        const sel = page.locator('.ant-select').filter({ hasText: 'Tất cả quỹ / tài khoản' }).first();
                        await sel.waitFor({ state: 'visible' });
                        const box = await sel.boundingBox();
                        if (ctx.recordVideo && box) {
                            const { x, y } = boxCenter(box);
                            await page.mouse.move(x, y, { steps: 15 });
                            await page.waitForTimeout(200);
                        }
                        await sel.click();
                        const dd = page.locator('.ant-select-dropdown:visible:not(.ant-select-dropdown-hidden)').last();
                        const opt = dd.locator('.ant-select-item-option').filter({ hasText: ctx.shared.cashName }).first();
                        const target = (await opt.count()) ? opt : dd.locator('.ant-select-item-option').first();
                        await target.waitFor({ state: 'visible' });
                        if (ctx.recordVideo) {
                            const ob = await target.boundingBox();
                            if (ob) {
                                const { x, y } = boxCenter(ob);
                                await page.mouse.move(x, y, { steps: 12 });
                                await page.waitForTimeout(200);
                            }
                        }
                        await target.click();
                    },
                },
                { type: 'wait', text: 'Xem tất cả tài khoản' }),
            step(2, 'FIN-002-step-03-vi.webp', reveal('Số dư cuối kỳ'), expect('Số dư cuối kỳ')),
        ],
    },
    'FIN-010': {
        route: '/orders', role: 'Kế Toán', setup,
        result: 'Phần tiền dư được chọn để tạo Credit cấn trừ đơn khác, chưa ghi thu.',
        steps: [
            step(0, 'FIN-010-step-01-vi.webp', ...payments(), ...preparePayment(5000000)),
            step(1, 'FIN-010-step-02-vi.webp', choose('Tạo Credit (cấn trừ đơn khác)'), checked(/Tạo Credit/),
                { type: 'expect', within: 'dialog', text: /Số tiền dư:/ }),
        ],
    },
    'FIN-022': {
        route: '/finance', role: 'Kế Toán', setup,
        result: 'Bảng đối chiếu kỳ hiển thị số kiểm thực tế và chênh lệch trước khi khóa.',
        steps: [
            step(0, 'FIN-022-step-01-vi.webp', tab('PERIODS'), click(/Tải lại/),
                reveal('Số kiểm thực tế'), { type: 'expect', role: 'columnheader', name: 'Chênh lệch' }),
        ],
    },
    'FIN-023': {
        route: '/finance?tab=CUSTOMER_OPENING', role: 'Kế Toán', allowSameOriginWrite: true,
        setup: [...setup, { type: 'custom', fn: ensureOpeningBalanceContext }],
        result: 'Đã lưu công nợ đầu kỳ cho khách hàng mới và hiển thị dòng công nợ trong bảng.',
        steps: [
            step(1, 'FIN-023-step-02-vi.webp', tab('CUSTOMER_OPENING'),
                click(/Nhập công nợ đầu kỳ/),
                { type: 'wait', role: 'dialog' }),
            step(2, 'FIN-023-step-03-vi.webp',
                {
                    type: 'custom',
                    fn: async ({ page, ctx }) => {
                        await executeAction(page, {
                            type: 'select',
                            within: 'dialog',
                            role: 'combobox',
                            search: ctx.shared.openingCustomerName,
                            option: new RegExp(ctx.shared.openingCustomerName),
                        }, ctx);
                    },
                },
                { type: 'fill', within: 'dialog', label: /Số dư phải thu đầu kỳ/i, value: '1500000' },
                fill('Chứng từ đối chiếu', 'Biên bản Demo 01'),
                { type: 'click', within: 'dialog', role: 'button', name: 'Lưu', exact: true },
                { type: 'wait', text: 'Đã lưu công nợ đầu kỳ', exact: true },
                {
                    type: 'custom',
                    fn: async ({ page, ctx }) => {
                        await executeAction(page, {
                            type: 'fill',
                            placeholder: 'Tìm mã KH, tên KH, mã đầu kỳ...',
                            value: ctx.shared.openingCustomerName,
                        }, ctx);
                        await executeAction(page, {
                            type: 'expect',
                            role: 'row',
                            name: new RegExp(ctx.shared.openingCustomerName),
                        }, ctx);
                    },
                },
                { type: 'expect', role: 'row', name: /Khách hàng Test CNĐK/i }),
        ],
    },

    // Chỉ đọc, dữ liệu sẵn có trên demo: quay ngay bằng KH_SHOT_LOGIN=demo-button KH_SHOT_ARTICLES=FIN-020.
    'FIN-020': {
        route: '/finance', role: 'Kế Toán', setup,
        result: 'Tab Lợi Nhuận SO hiện cột Tổng Chi Dự Kiến, LN Dự kiến và Biên LN của các đơn bán; bảng cuộn sang phải để thấy đủ các cột lợi nhuận.',
        steps: [
            step(1, 'FIN-020-step-02-vi.webp',
                { type: 'goto', path: '/finance' },
                { type: 'click', role: 'tab', name: /Lợi Nhuận SO/ },
                { type: 'wait', role: 'columnheader', name: /Tổng Chi Dự Kiến/ },
                custom(async page => {
                    const row = page.locator('.ant-table-row').filter({ hasText: 'Công ty Khách hàng Mẫu A' }).first();
                    await row.waitFor({ state: 'visible' });
                    await row.hover();
                    await page.waitForTimeout(800);
                    // Cuộn ngang bảng sang phải để thấy các cột LN Dự kiến và Biên LN.
                    await page.evaluate(async () => {
                        const els = [...document.querySelectorAll('.ant-table-body, .ant-table-content')]
                            .filter(e => e.scrollWidth > e.clientWidth + 1);
                        for (const el of els) el.scrollTo({ left: el.scrollWidth, behavior: 'smooth' });
                        await new Promise(r => setTimeout(r, 1200));
                    });
                }),
                { type: 'expect', role: 'columnheader', name: /Biên LN/ },
                { type: 'expect', role: 'columnheader', name: /LN dự kiến/i }),
        ],
    },
    // CẦN S12 (DEMO-S12-PO: PO đã nhận hàng, chưa chi). Dừng ở hộp "Thêm Đợt Thanh Toán", không bấm xác nhận chi
    // (công cụ chặn thanh toán), kết quả nhìn thấy: tổng tiền, đã thanh toán, còn lại cần thanh toán.
    'FIN-013': {
        route: '/purchasing', role: 'Kế Toán', setup, needsSeed: 'S12',
        result: 'Lịch sử thanh toán của DEMO-S12-PO hiện Còn lại cần thanh toán bằng tổng tiền đơn; hộp chi tiền mở sẵn, chưa lưu.',
        steps: [
            step(1, 'FIN-013-step-02-vi.webp',
                { type: 'goto', path: '/purchasing' },
                { type: 'fill', placeholder: /Tìm/, value: 'DEMO-S12-PO' },
                { type: 'click', within: { rowText: /DEMO-S12-PO/ }, role: 'button', name: /eye/ },
                { type: 'click', role: 'tab', name: 'Lịch sử thanh toán', within: 'dialog' },
                { type: 'wait', text: 'Còn lại cần thanh toán', within: 'dialog' },
                { type: 'expect', text: 'Còn lại cần thanh toán', within: 'dialog' }),
            step(2, 'FIN-013-step-03-vi.webp',
                { type: 'click', role: 'button', name: /Thêm thanh toán/, within: 'dialog' },
                { type: 'expect', role: 'button', name: /Xác nhận chi tiền/, within: 'dialog' }),
        ],
    },
};
