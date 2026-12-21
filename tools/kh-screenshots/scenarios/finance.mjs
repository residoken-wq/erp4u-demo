/**
 * Kịch bản Playwright cho nhóm bài Knowledge Hub Tài chính (`finance.ts`).
 * Chỉ dùng dữ liệu giả của tenant demo; các thao tác gửi ra ngoài / xóa dừng ở hộp xác nhận.
 * Sidebar được làm mờ bằng CSS trước khi chụp.
 */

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
    { type: 'fill', placeholder: 'Tìm kiếm...', value: code },
    click(undefined, { rowText: new RegExp(code, 'i') }),
    { type: 'click', role: 'tab', name: /3\. (Thanh toán|TT)/, within: 'dialog' },
    { type: 'wait', text: 'Đã TT', within: 'dialog' },
];

// Không gửi /finance/payment, kể cả khi tạo nháp.
const preparePayment = amount => [
    click(/Thêm thanh toán/, 'dialog'),
    { type: 'wait', text: 'Thêm Đợt Thanh Toán', within: 'dialog' },
    custom(page => page.getByRole('dialog').last().getByRole('spinbutton').first().fill(String(amount))),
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
        route: '/orders', role: 'Kế Toán', setup,
        result: 'Khoản thu 100.000 đồng đã chọn loại Thanh Toán, chưa xác nhận thu.',
        steps: [
            step(2, 'FIN-006-step-02-vi.webp', ...payments('SO-2026-002'), ...preparePayment(100000)),
            step(3, 'FIN-006-step-03-vi.webp', choose('Thanh Toán'), checked('Thanh Toán'),
                { type: 'expect', within: 'dialog', role: 'button', name: 'Lưu Đã Thu Tiền' }),
        ],
    },
    'FIN-009': {
        route: '/orders', role: 'Kế Toán', setup,
        result: 'Lịch sử thu và số tiền còn lại của đơn bán hiện trong thẻ Thanh toán.',
        steps: [
            step(2, 'FIN-009-step-02-vi.webp', ...payments('SO-2026-002'),
                { type: 'wait', role: 'columnheader', name: 'Ngày TT', within: 'dialog' },
                { type: 'expect', text: 'Còn lại', exact: true, within: 'dialog' }),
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
    'FIN-015': {
        route: '/finance', role: 'Kế Toán', setup, allowSameOriginWrite: true,
        result: 'Giao dịch thu Demo 01 đã lưu diễn giải mới và được hạch toán.',
        steps: [
            step(1, 'FIN-015-step-02-vi.webp', tab('CATEGORIES'),
                { type: 'fill', label: 'Tên danh mục', value: 'Thu Demo 01' },
                custom(page => page.locator('label').filter({ has: page.locator('input[value="INCOME"]') }).click()),
                click(/Thêm Danh mục/), expect('Đã thêm danh mục mới'), tab('INCOME'),
                custom(async page => {
                    const row = page.getByRole('row', { name: /DEMO-S|Khách hàng Test/i })
                        .filter({ has: page.locator('button:enabled').filter({ hasText: 'Hạch toán' }) }).first();
                    await row.getByRole('img', { name: 'edit' }).click();
                }),
                custom(async page => {
                    await page.getByRole('dialog').last().locator('.ant-select').nth(4).click({ force: true });
                    await page.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: 'Thu Demo 01' }).first().click();
                }),
                fill('Diễn giải / Lý do', 'Thu Demo 01 FIN-015'), click('Lưu Phiếu', 'dialog'),
                { type: 'wait', text: 'Cập nhật thành công' }),
            step(2, 'FIN-015-step-03-vi.webp', click(/Hạch toán/, { rowText: 'Thu Demo 01 FIN-015' }),
                fill('Số Hóa Đơn VAT / Chứng Từ', 'DEMO-FIN-015'), click('Lưu Hạch Toán', 'dialog'),
                { type: 'expect', within: { rowText: 'Thu Demo 01 FIN-015' }, text: 'Đã HT', exact: true }),
        ],
    },
    'FIN-016': {
        route: '/orders', role: 'Kế Toán', setup,
        result: 'Hộp xác nhận xóa phiếu thu nháp hiện mã phiếu và số tiền.',
        steps: [
            step(1, 'FIN-016-step-02-vi.webp', ...payments(),
                { type: 'wait', within: 'dialog', text: 'Nháp (Chờ TT)' }),
            step(2, 'FIN-016-step-03-vi.webp',
                { type: 'click', within: { rowText: /Nháp \(Chờ TT\)/ }, role: 'img', name: 'delete' },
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
        result: 'Danh sách vận đơn và thẻ Cước Vận Chuyển / Chờ Duyệt Chi ở Tài chính; demo hiện chưa có vận đơn có cước nên không lập phiếu chi.',
        steps: [
            step(1, 'FIN-018-step-02-vi.webp', { type: 'goto', path: '/inventory/deliveries' },
                { type: 'wait', role: 'row', name: /DEMO-S06/ }),
            step(2, 'FIN-018-step-03-vi.webp', { type: 'goto', path: '/finance' },
                { type: 'expect', text: /Cước Vận Chuyển/ }),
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
        route: '/finance', role: 'Kế Toán', setup,
        result: 'Sổ quỹ theo tháng hiển thị số dư cuối kỳ của tài khoản đã chọn.',
        steps: [
            step(0, 'FIN-002-step-01-vi.webp', tab('CASH_ACCOUNTS')),
            step(1, 'FIN-002-step-02-vi.webp', tab('LEDGER'),
                custom(page => page.locator('.ant-select').filter({ hasText: 'Tất cả quỹ / tài khoản' }).click()),
                custom(page => page.locator('.ant-select-dropdown:visible .ant-select-item-option').first().click()),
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
        route: '/finance', role: 'Kế Toán', setup, allowSameOriginWrite: true,
        result: 'Hiện xác nhận lưu công nợ, yêu cầu đối chiếu hoặc trạng thái chưa cấu hình ngày chuyển đổi.',
        steps: [
            step(1, 'FIN-023-step-02-vi.webp', tab('CUSTOMER_OPENING')),
            step(2, 'FIN-023-step-03-vi.webp', click(/Nhập công nợ đầu kỳ/),
                { type: 'select', within: 'dialog', role: 'combobox', search: 'Khách hàng Test 01', option: /Khách hàng Test 01/ },
                custom(page => page.getByRole('dialog').last().getByRole('spinbutton').fill('100000')),
                fill('Chứng từ đối chiếu', 'Biên bản Demo 01'),
                custom(async page => {
                    const dlg = page.getByRole('dialog').last();
                    if (!await dlg.getByText('Chưa cấu hình', { exact: true }).isVisible()) {
                        await dlg.getByRole('button', { name: 'Lưu', exact: true }).click();
                    }
                }),
                { type: 'expect', text: /^(Đã lưu công nợ đầu kỳ|Xác nhận không trùng|Chưa cấu hình)$/ }),
        ],
    },
};
