import { blurSidebar, gotoBlur } from '../scenario-helpers.mjs';
import { executeAction } from '../scenarios.mjs';

const tab = name => ({ type: 'click', role: 'tab', name });
const column = name => ({ role: 'columnheader', name, exact: true });
const view = (id, route, result, target, ...actions) => ({
    route, role: 'Admin', result,
    steps: [{
        stepIndex: 0,
        file: `${id}-step-01-vi.png`,
        actions: [
            ...gotoBlur(route), ...actions,
            { type: 'hover', ...target },
            { type: 'expect', ...target },
        ],
    }],
});

// Ô liên kết cần ID số. Chỉ dùng phản hồi của danh sách đơn trên giao diện.
async function findDemoOrder({ page, ctx }) {
    const [response] = await Promise.all([
        page.waitForResponse(res => {
            const url = new URL(res.url());
            return url.origin === new URL(ctx.base).origin && url.pathname.endsWith('/sales')
                && res.request().method() === 'GET' && ['xhr', 'fetch'].includes(res.request().resourceType()) && res.ok();
        }, { timeout: ctx.timeout }),
        executeAction(page, { type: 'goto', path: '/orders' }, ctx),
    ]);
    await blurSidebar({ page });
    const orders = await response.json();
    const demo = orders.find(order => /^DEMO-S\d+-SO/i.test(order.order_code) && Number.isSafeInteger(order.id));
    if (!demo) throw new Error('Không tìm thấy đơn bán DEMO-S để liên kết thiết kế.');
    ctx.shared.orderId = demo.id;
}

const fill = (label, value) => ({ type: 'fill', within: 'dialog', label, value });


// Tạo sẵn đơn thiết kế demo (Khách hàng Test 01) ở đúng trạng thái cần quay, qua phiên Admin trong context riêng (không vào video).
const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const STATUS_FLOW = ['DESIGN_ASSIGNED', 'DESIGNING', 'DEMO_SENT', 'CUSTOMER_REVIEWING', 'CUSTOMER_APPROVED'];

async function createDesignOrder(ctx, upToStatus) {
    const session = await ctx.getSessionForRole('Admin');
    const helperCtx = await ctx.browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: session });
    try {
        const hp = await helperCtx.newPage();
        await hp.goto(new URL('/designs', ctx.base).href, { waitUntil: 'domcontentloaded' });
        await hp.waitForTimeout(1500);
        const flow = upToStatus ? STATUS_FLOW.slice(0, STATUS_FLOW.indexOf(upToStatus) + 1) : [];
        ctx.shared.designCode = await hp.evaluate(async statuses => {
            const token = localStorage.getItem('token') || localStorage.getItem('access_token');
            const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
            const res = await fetch('/api/designs/orders', {
                method: 'POST', headers,
                body: JSON.stringify({ school_name: 'Khách hàng Test 01', product_type: 'Túi', dimensions: '50x41 cm', quantity: 100 }),
            });
            if (!res.ok) throw new Error(`Tạo đơn thiết kế demo lỗi HTTP ${res.status}`);
            const order = await res.json();
            for (const status of statuses) {
                const r = await fetch(`/api/designs/orders/${order.id}/status`, { method: 'PUT', headers, body: JSON.stringify({ status }) });
                if (!r.ok) throw new Error(`Đặt trạng thái ${status} lỗi HTTP ${r.status}`);
            }
            return order.code;
        }, flow);
    } finally {
        await helperCtx.close();
    }
}

const prepareOrder = upToStatus => ({ type: 'custom', fn: ({ ctx }) => createDesignOrder(ctx, upToStatus) });
const searchOrder = { type: 'custom', fn: ({ page, ctx }) => executeAction(page,
    { type: 'fill', placeholder: 'Tìm theo mã, tên đơn vị...', value: ctx.shared.designCode }, ctx) };
// Mở chi tiết đơn vừa tạo: vào tab, tìm theo mã rồi bấm Chi tiết ở đúng dòng.
const openDetail = [
    ...gotoBlur('/designs'),
    tab('Đơn Thiết Kế'),
    searchOrder,
    { type: 'custom', fn: ({ page, ctx }) => executeAction(page,
        { type: 'click', within: { rowText: new RegExp(ctx.shared.designCode) }, role: 'button', name: /Chi tiết/ }, ctx) },
    { type: 'wait', role: 'dialog' },
];
const desScenario = (result, setupStatus, resultHoldMs, ...actions) => ({
    route: '/designs', role: 'Admin', allowSameOriginWrite: true, resultHoldMs, result,
    setup: [prepareOrder(setupStatus)],
    steps: [{ stepIndex: 0, file: 'DES-step-01-vi.png', actions }],
});
const withFile = (scn, id) => { scn.steps[0].file = `${id}-step-01-vi.png`; return scn; };
const progressBtn = name => ({ type: 'click', within: 'dialog', role: 'button', name });

export default {
    'FAQ-002': view('FAQ-002', '/help/FAQ-002', 'Hướng dẫn nêu độ dài tối thiểu của mật khẩu mới.',
        { text: /^Chọn mật khẩu mới có ít nhất 8 ký tự/ }),
    'FAQ-009': view('FAQ-009', '/sales', 'Bảng báo giá hiển thị cột thao tác để kiểm tra khả năng chốt đơn.',
        column('Thao tác'), tab(/Báo Giá/)),
    'FAQ-012': view('FAQ-012', '/orders', 'Danh sách lọc theo đơn đã giao hiển thị cột trạng thái.',
        column('Trạng Thái'), tab('Đã Giao')),
    'FAQ-015': view('FAQ-015', '/inventory?tab=RECEIPTS', 'Bảng nhập chờ duyệt hiển thị mã phiếu để đối chiếu.',
        column('Mã Phiếu')),
    'FAQ-017': view('FAQ-017', '/help/FAQ-017', 'Hướng dẫn nêu cách bổ sung mặt hàng vào nháp PO.',
        { text: /^Trong nháp PO, thêm mặt hàng/ }),
    'FAQ-024': view('FAQ-024', '/qc', 'Danh sách phiếu QC hiển thị tỷ lệ lỗi.',
        column('% Lỗi'), tab('Danh sách Phiếu QC')),
    'FAQ-029': view('FAQ-029', '/hr', 'Danh sách chấm công của nhân viên demo hiển thị cột Check-in.',
        column('Check-in'), tab('Chấm công'),
        { type: 'click', within: { role: 'tabpanel', name: /Chấm công/ }, text: /Nhân viên Test 01|Nhân viên Demo|DEMO-S\d+/i },
        { type: 'click', role: 'img', name: 'unordered-list' }),
    'DES-001': {
        route: '/designs', role: 'Admin', allowSameOriginWrite: true,
        result: 'Danh sách hiển thị đơn thiết kế cho Khách hàng Test DES01 sau khi lưu với ID đơn bán demo.',
        steps: [{
            stepIndex: 0, file: 'DES-001-step-01-vi.png',
            actions: [
                { type: 'custom', fn: findDemoOrder },
                ...gotoBlur('/designs'),
                tab('Đơn Thiết Kế'),
                { type: 'click', role: 'button', name: /Tạo Đơn Thiết Kế/ },
                fill('Tên đơn vị (Tiếng Việt/Anh)', 'Khách hàng Test DES01'),
                { type: 'custom', fn: ({ page, ctx }) => executeAction(page,
                    fill('Liên kết Đơn hàng (SO / PO)', String(ctx.shared.orderId)), ctx) },
                { type: 'select', within: 'dialog', label: 'Loại sản phẩm', option: /^Túi$/ },
                fill('Kích thước', '50x41 cm'),
                fill('Số lượng đặt', '100'),
                { type: 'click', within: 'dialog', role: 'button', name: 'Lưu Đơn Thiết Kế' },
                { type: 'wait', text: 'Tạo đơn thiết kế thành công' },
                { type: 'fill', placeholder: 'Tìm theo mã, tên đơn vị...', value: 'Khách hàng Test DES01' },
                { type: 'expect', role: 'row', name: /Khách hàng Test DES01/ },
            ],
        }],
    },
    'DES-003': withFile(desScenario(
        'Tệp Mau_in_Test_01.png xuất hiện trong khung “Quản lý File Thiết kế” kèm thời gian tải và liên kết “Tải xuống”.', undefined, 2500,
        ...openDetail,
        { type: 'custom', fn: async ({ page, ctx }) => {
            const [chooser] = await Promise.all([
                page.waitForEvent('filechooser'),
                executeAction(page, progressBtn('Tải lên File Thiết kế'), ctx),
            ]);
            await chooser.setFiles({ name: 'Mau_in_Test_01.png', mimeType: 'image/png', buffer: TINY_PNG });
        } },
        { type: 'expect', within: 'dialog', text: 'Mau_in_Test_01.png', exact: true },
        { type: 'expect', within: 'dialog', role: 'link', name: 'Tải xuống' }), 'DES-003'),

    'DES-005': {
        route: '/designs', role: 'Admin',
        result: 'Tab Xếp Sơ Đồ Đa Mặt hiển thị Bảng Thống Kê (Dự kiến thực tế) sau khi xếp tự động từ đơn DEMO-S11-POGC-01.',
        steps: [
            {
                stepIndex: 0, file: 'DES-005-step-01-vi.png',
                actions: [
                    ...gotoBlur('/designs'),
                    tab('Xếp Sơ Đồ Đa Mặt'),
                    { type: 'wait', placeholder: 'Tìm theo SKU hoặc Tên sản phẩm...' },
                    { type: 'fill', placeholder: 'Tìm theo SKU hoặc Tên sản phẩm...', value: 'Gia công in logo mẫu Test 01' },
                    { type: 'wait', role: 'row', name: /DEMO-S11-POGC-01/ },
                    { type: 'custom', fn: async ({ page, ctx }) => {
                        const pick = page.getByRole('button', { name: 'Chọn Thiết kế' }).first();
                        if (!await pick.isVisible().catch(() => false)) {
                            const poRow = page.getByRole('row', { name: /DEMO-S11-POGC-01/ }).first();
                            await poRow.getByRole('button', { name: /Mở rộng|Expand/i }).click();
                            await pick.waitFor({ state: 'visible', timeout: ctx.timeout });
                        }
                        await pick.click();
                    } },
                    { type: 'expect', role: 'button', name: 'Đang chọn' },
                ],
            },
            {
                stepIndex: 1, file: 'DES-005-step-02-vi.png',
                actions: [
                    { type: 'click', role: 'button', name: 'Tiếp Tục' },
                    { type: 'wait', role: 'button', name: /Thêm Mặt Vải \/ Chi tiết/ },
                    { type: 'click', role: 'button', name: /Thêm Mặt Vải \/ Chi tiết/ },
                    { type: 'custom', fn: async ({ page, ctx }) => {
                        const nameInput = page.getByRole('tabpanel', { name: 'Mặt vải 2' }).getByRole('textbox').first();
                        await nameInput.waitFor({ state: 'visible', timeout: ctx.timeout });
                        await nameInput.fill('Mặt sau');
                    } },
                    { type: 'expect', role: 'tab', name: 'Mặt sau' },
                ],
            },
            {
                stepIndex: 2, file: 'DES-005-step-03-vi.png',
                actions: [
                    { type: 'click', role: 'button', name: 'Tiếp Tục' },
                    { type: 'custom', fn: async ({ page, ctx }) => {
                        const packBtn = page.getByRole('button', { name: 'Chạy Tự Động Xếp Tất Cả' });
                        const skipBtn = page.getByRole('dialog').last().getByRole('button', { name: /Bỏ qua \(Tạo mới\)/ });
                        await Promise.race([
                            packBtn.waitFor({ state: 'visible', timeout: ctx.timeout }),
                            skipBtn.waitFor({ state: 'visible', timeout: ctx.timeout }),
                        ]);
                        if (await skipBtn.isVisible().catch(() => false)) {
                            await skipBtn.click();
                            await packBtn.waitFor({ state: 'visible', timeout: ctx.timeout });
                        }
                    } },
                    { type: 'click', role: 'button', name: 'Chạy Tự Động Xếp Tất Cả' },
                    { type: 'wait', role: 'dialog', name: 'Cấu hình Tự Động Xếp Sơ Đồ' },
                    { type: 'click', within: 'dialog', role: 'button', name: 'Tính toán & Chạy' },
                    { type: 'expect', text: 'Bảng Thống Kê (Dự kiến thực tế)', exact: true },
                ],
            },
        ],
    },

    'DES-007': withFile(desScenario(
        'Hộp “Tạo Link Gửi Khách Duyệt Mẫu” hiện sau khi bấm Gửi Demo cho Khách; đơn chuyển sang bước Gửi Demo.', 'DESIGNING', 2500,
        ...openDetail,
        progressBtn('Gửi Demo cho Khách'),
        { type: 'expect', role: 'dialog', name: 'Tạo Link Gửi Khách Duyệt Mẫu' }), 'DES-007'),

    'DES-010': withFile(desScenario(
        'Thông báo “Đã cập nhật trạng thái” xuất hiện; đơn chuyển sang trạng thái Khách đã chốt mẫu.', 'CUSTOMER_REVIEWING', 1500,
        ...openDetail,
        progressBtn('Khách Đã Chốt Mẫu'),
        { type: 'expect', text: 'Đã cập nhật trạng thái', exact: true }), 'DES-010'),

    'DES-011': withFile(desScenario(
        'Thông báo “Đã cập nhật trạng thái” xuất hiện; đơn đã chốt chuyển sang bước Gửi Xưởng.', 'CUSTOMER_APPROVED', 1500,
        ...openDetail,
        progressBtn('Gửi Xưởng In'),
        { type: 'expect', text: 'Đã cập nhật trạng thái', exact: true }), 'DES-011'),

    'DES-012': withFile(desScenario(
        'Danh sách lọc theo trạng thái “Khách đã chốt” hiển thị đơn demo của Khách hàng Test 01 với cột Deadline TK và Người phụ trách.', 'CUSTOMER_APPROVED', 2500,
        ...gotoBlur('/designs'),
        tab('Đơn Thiết Kế'),
        { type: 'fill', placeholder: 'Tìm theo mã, tên đơn vị...', value: 'Khách hàng Test 01' },
        { type: 'click', text: 'Tất cả trạng thái', exact: true },
        { type: 'click', text: 'Khách đã chốt', exact: true },
        { type: 'expect', role: 'row', name: /Khách hàng Test 01.*CUSTOMER_APPROVED/ }), 'DES-012'),
    'GLO-003': view('GLO-003', '/users/groups', 'Danh sách nhóm hiển thị cột quyền hạn.', column('Quyền hạn')),
    'GLO-004': view('GLO-004', '/products', 'Danh mục sản phẩm hiển thị mã SKU.', column('Mã (SKU)')),
};
