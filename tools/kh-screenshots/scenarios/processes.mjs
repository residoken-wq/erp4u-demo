/**
 * Kịch bản Playwright cho nhóm bài Knowledge Hub Quy trình (`processes.ts`, BP-001..BP-016).
 * Ưu tiên getByRole / getByText / getByPlaceholder / getByLabel, chỉ dùng dữ liệu giả.
 * Sidebar (.ant-layout-sider) và cột lương (/hr) được làm mờ bằng CSS trước khi chụp.
 */

async function blurSidebar({ page }) {
    await page.addInitScript(() => {
        const add = () => {
            if (document.getElementById('kh-blur')) return;
            const style = document.createElement('style');
            style.id = 'kh-blur';
            style.textContent = '.ant-layout-sider, .ant-layout-sider * { filter: blur(6px) !important; }'
                + ' .kh-blur { filter: blur(6px) !important; }';
            document.head?.appendChild(style);
        };
        document.addEventListener('DOMContentLoaded', add);
        add();
    });
    await page.evaluate(() => {
        if (!document.getElementById('kh-blur')) {
            const style = document.createElement('style');
            style.id = 'kh-blur';
            style.textContent = '.ant-layout-sider, .ant-layout-sider * { filter: blur(6px) !important; }'
                + ' .kh-blur { filter: blur(6px) !important; }';
            document.head?.appendChild(style);
        }
        document.querySelectorAll('table').forEach(table => {
            const heads = Array.from(table.querySelectorAll('thead th'));
            const idx = heads.findIndex(th => /^\s*Lương CB\s*$/.test(th.textContent ?? ''));
            if (idx < 0) return;
            table.querySelectorAll('tbody tr').forEach(tr => {
                const cell = tr.children[idx];
                if (cell && !tr.classList.contains('ant-table-measure-row')) cell.classList.add('kh-blur');
            });
        });
    }).catch(() => {});
}

const setup = [{ type: 'custom', fn: blurSidebar }];
const applyBlur = { type: 'custom', fn: blurSidebar };

const projectTitle = 'Dự án Test BP-013-' + String(Date.now()).slice(-6);
const button = name => ({ type: 'click', role: 'button', name });
const dialogButton = name => ({ ...button(name), within: 'dialog' });
const inDialog = text => ({ within: 'dialog', text });

async function openFirstVisibleOrder(page) {
    await page.getByPlaceholder(/^(Tìm kiếm\.\.\.|Tìm mã đơn, khách hàng\.\.\.)$/).first().fill('DEMO-S');
    await page.getByText(/^DEMO-S\d+.*SO/i).first().click();
    await page.getByRole('dialog').last().waitFor();
}

async function openFirstVisiblePO(page) {
    await page.getByPlaceholder('Tìm PO...').fill('DEMO-S');
    await page.getByText(/^DEMO-S\d+.*PO/i).first().click();
    await page.getByRole('dialog').last().waitFor();
}

async function openFirstPfoCard(page) {
    await page.getByRole('tab', { name: /Kanban Theo Dõi/i }).click();
    const card = page.locator('.ant-tabs-tabpane-active .ant-card').filter({ hasText: /DEMO-S\d+/i }).last();
    if (!await card.isVisible()) return false;
    await card.click();
    await page.getByRole('dialog').last().waitFor();
    return true;
}

async function switchInventoryTab(page, pattern) {
    const tab = page.getByRole('tab', { name: pattern }).first();
    // Trang kho nạp lại dữ liệu sau khi mở: bấm lại đến khi tab thật sự được chọn.
    for (let i = 0; i < 5; i++) {
        await tab.click();
        await page.waitForTimeout(1000);
        if ((await tab.getAttribute('aria-selected')) === 'true') break;
    }
}

export default {
    'BP-001': {
        route: '/sales',
        role: 'Admin',
        setup,
        result: 'Mở phiếu thu của đơn bán mẫu, chưa ghi tiền.',
        steps: [
            {
                stepIndex: 1,
                file: 'BP-001-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/sales' },
                    applyBlur,
                    { type: 'click', role: 'tab', name: /Báo Giá/i },
                ],
            },
            {
                stepIndex: 2,
                file: 'BP-001-step-02-vi.png',
                actions: [
                    { type: 'goto', path: '/planning' },
                    applyBlur,
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const opened = await openFirstPfoCard(page);
                            if (!opened) {
                                await page.getByRole('tab', { name: /Booking giữ hàng/i }).click();
                            }
                        },
                    },
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-001-step-03-vi.png',
                actions: [
                    { type: 'goto', path: '/orders' },
                    applyBlur,
                    { type: 'custom', fn: async ({ page }) => { await openFirstVisibleOrder(page); } },
                    { type: 'click', within: 'dialog', role: 'tab', name: /^(Giao hàng & Kho|GH)$/i },
                    { type: 'click', within: 'dialog', role: 'button', name: /Tạo Phiếu Xuất Kho/i, optional: true },
                ],
            },
            {
                stepIndex: 4,
                file: 'BP-001-step-04-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    applyBlur,
                    { type: 'custom', fn: async ({ page }) => { await switchInventoryTab(page, /Yêu cầu Xuất kho/i); } },
                ],
            },
            {
                stepIndex: 5,
                file: 'BP-001-step-05-vi.png',
                actions: [
                    { type: 'goto', path: '/orders' },
                    applyBlur,
                    { type: 'custom', fn: async ({ page }) => { await openFirstVisibleOrder(page); } },
                    { type: 'click', within: 'dialog', role: 'tab', name: /^(Thanh toán|TT)$/i },
                    { type: 'click', within: 'dialog', role: 'button', name: /Tạo thanh toán/i },
                    { type: 'expect', within: 'dialog', text: 'Thêm Đợt Thanh Toán' },
                ],
            },
        ],
    },

    'BP-002': {
        route: '/purchasing',
        role: 'Admin',
        setup,
        result: 'Kiểm tra khoản chi cho đơn mua trước khi thanh toán.',
        steps: [
            {
                stepIndex: 1,
                file: 'BP-002-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    applyBlur,
                    { type: 'click', role: 'tab', name: /Tổng Hợp Nhu Cầu NPL/i },
                ],
            },
            {
                stepIndex: 2,
                file: 'BP-002-step-02-vi.png',
                actions: [
                    { type: 'click', role: 'tab', name: /Tất cả PO/i },
                    { type: 'custom', fn: async ({ page }) => { await openFirstVisiblePO(page); } },
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-002-step-03-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    applyBlur,
                    { type: 'custom', fn: async ({ page }) => { await switchInventoryTab(page, /Nhập chờ duyệt/i); } },
                ],
            },
            {
                stepIndex: 4,
                file: 'BP-002-step-04-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    applyBlur,
                    { type: 'custom', fn: async ({ page }) => { await openFirstVisiblePO(page); } },
                    { type: 'click', within: 'dialog', role: 'tab', name: /Lịch sử thanh toán/i },
                    { type: 'click', within: 'dialog', role: 'button', name: /Thêm thanh toán/i },
                    { type: 'expect', within: 'dialog', text: 'Số tiền chi (₫)' },
                ],
            },
        ],
    },

    'BP-003': {
        route: '/products',
        role: 'Admin',
        setup,
        result: 'Xác nhận nhập kho phiếu mẫu sau đối chiếu.',
        allowSameOriginWrite: true,
        steps: [
            {
                stepIndex: 0,
                file: 'BP-003-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/products' },
                    applyBlur,
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const row = page.getByRole('row', { name: /DEMO-S\d+-SP/i }).first();
                            await row.waitFor({ state: 'visible' });
                            await row.getByRole('button', { name: /edit/i }).first().click();
                            const dlg = page.getByRole('dialog').last();
                            await dlg.waitFor({ state: 'visible' });
                            await dlg.getByRole('tab', { name: /BOM/i }).first().click();
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'BP-003-step-02-vi.png',
                actions: [
                    { type: 'goto', path: '/planning' },
                    applyBlur,
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const opened = await openFirstPfoCard(page);
                            if (!opened) {
                                await page.getByRole('tab', { name: /Lệnh sản xuất/i }).click();
                            }
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'BP-003-step-03-vi.png',
                actions: [
                    { type: 'goto', path: '/qc' },
                    applyBlur,
                    { type: 'click', role: 'button', name: /Tạo Phiếu QC|Tạo QC/i },
                    { type: 'wait', role: 'dialog' },
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-003-step-04-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    applyBlur,
                    { type: 'custom', fn: async ({ page }) => { await switchInventoryTab(page, /Nhập chờ duyệt/i); } },
                    { type: 'custom', fn: async ({ page }) => {
                        const rows = page.locator('.ant-tabs-tabpane-active tbody tr').filter({ hasText: /PNK-\d+/ });
                        // Phiếu của PO nhập NPL mẫu (PO-NHAP): số lượng hợp lệ. Phiếu gia công biến thể có thể bị từ chối số lượng.
                        const seed = rows.filter({ hasText: /PO-NHAP|DEMO-S\d+/ });
                        const row = (await seed.count()) ? seed.first() : rows.first();
                        await row.getByRole('button', { name: /Nhập Kho$/ }).click();
                    } },
                    { type: 'wait', ...inDialog('Ngày nhận hàng thực tế') },
                    { type: 'custom', fn: async ({ page }) => {
                        const qty = page.getByRole('dialog').last().locator('tbody input').last();
                        // Ô số lượng hiển thị sẵn số đặt nhưng form chỉ ghi nhận khi giá trị thay đổi: nhận 1 đơn vị (nhận từng phần).
                        await qty.fill('1');
                    } },
                    dialogButton(/Xác nhận Nhập Kho/),
                    { type: 'expect', text: 'Đã nhập kho thành công' },
                ],
            },
        ],
    },

    'BP-004': {
        route: '/inventory',
        role: 'Quản Lý Kho',
        setup,
        result: 'Ghi điều chỉnh tăng tồn mẫu hoặc tạo phiếu chờ duyệt.',
        allowSameOriginWrite: true,
        steps: [
            {
                stepIndex: 0,
                file: 'BP-004-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    applyBlur,
                    { type: 'fill', placeholder: /Tìm tên SP \/ SKU/i, value: 'DEMO-S', optional: true },
                    { type: 'click', role: 'tab', name: /Nhật Ký GD/i },
                ],
            },
            {
                stepIndex: 1,
                file: 'BP-004-step-02-vi.png',
                actions: [
                    { type: 'click', role: 'button', name: /Điều Chỉnh Kho/i },
                    { type: 'wait', role: 'dialog' },
                    { type: 'select', within: 'dialog', label: 'Mã hàng', search: 'DEMO-S', option: /^DEMO-S\d+/i },
                    { type: 'fill', within: 'dialog', label: 'Số lượng', value: '1' },
                    { type: 'fill', within: 'dialog', label: 'Lý do điều chỉnh', value: 'Kiểm đếm Demo 01' },
                    dialogButton('Xác nhận'),
                    { type: 'expect', text: /Điều chỉnh thành công|Đã tạo phiếu .* chờ duyệt/ },
                ],
            },
        ],
    },

    'BP-005': {
        route: '/finance',
        role: 'Kế Toán',
        setup,
        result: 'Đối chiếu bảng công nợ phải thu sau khi kiểm tra đơn bán.',
        steps: [
            {
                stepIndex: 1,
                file: 'BP-005-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/finance?tab=CASHFLOW' },
                    applyBlur,
                ],
            },
            {
                stepIndex: 2,
                file: 'BP-005-step-02-vi.png',
                actions: [
                    { type: 'goto', path: '/orders' },
                    applyBlur,
                    { type: 'custom', fn: async ({ page }) => { await openFirstVisibleOrder(page); } },
                    { type: 'click', within: 'dialog', role: 'tab', name: /^(Thanh toán|TT)$/i },
                    { type: 'click', within: 'dialog', role: 'button', name: /Tạo thanh toán/i },
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-005-step-03-vi.png',
                actions: [
                    { type: 'goto', path: '/finance?tab=CASHFLOW' },
                    applyBlur,
                    { type: 'scroll', text: 'Công nợ phải thu' },
                    { type: 'expect', text: 'Công nợ phải thu' },
                ],
            },
        ],
    },

    'BP-006': {
        route: '/finance',
        role: 'Admin',
        setup,
        result: 'Kiểm tra số còn lại trong lịch sử chi của PO.',
        steps: [
            {
                stepIndex: 1,
                file: 'BP-006-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/finance?tab=CASHFLOW' },
                    applyBlur,
                    { type: 'scroll', direction: 'down' },
                ],
            },
            {
                stepIndex: 2,
                file: 'BP-006-step-02-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    applyBlur,
                    { type: 'custom', fn: async ({ page }) => { await openFirstVisiblePO(page); } },
                    { type: 'click', within: 'dialog', role: 'tab', name: /Lịch sử thanh toán/i },
                    { type: 'click', within: 'dialog', role: 'button', name: /Thêm thanh toán/i },
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-006-step-03-vi.png',
                actions: [
                    { type: 'press', key: 'Escape' },
                    { type: 'expect', within: 'dialog', text: 'Còn lại cần thanh toán' },
                ],
            },
        ],
    },

    'BP-007': {
        route: '/designs',
        role: 'Admin',
        setup,
        result: 'Đối chiếu trạng thái in trong bảng gửi xưởng.',
        steps: [
            {
                stepIndex: 0,
                file: 'BP-007-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/designs' },
                    applyBlur,
                    { type: 'click', role: 'tab', name: /Đơn Thiết Kế/i },
                    { type: 'click', role: 'button', name: /Tạo Đơn Thiết Kế/i },
                    { type: 'wait', role: 'dialog' },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const dlg = page.getByRole('dialog').last();
                            const nameInput = dlg.getByLabel(/Tên đơn vị/i).first();
                            if (await nameInput.isVisible().catch(() => false)) {
                                await nameInput.fill('Khách hàng Test 01');
                            }
                            const sizeInput = dlg.getByLabel(/Kích thước/i).first();
                            if (await sizeInput.isVisible().catch(() => false)) {
                                await sizeInput.fill('30x40 cm');
                            }
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'BP-007-step-02-vi.png',
                actions: [
                    { type: 'press', key: 'Escape' },
                    { type: 'click', role: 'tab', name: /Xếp Sơ Đồ Đa Mặt/i },
                ],
            },
            {
                stepIndex: 2,
                file: 'BP-007-step-03-vi.png',
                actions: [
                    { type: 'click', role: 'tab', name: /Đơn Thiết Kế/i },
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-007-step-04-vi.png',
                actions: [
                    { type: 'click', role: 'tab', name: /Bảng Gửi Xưởng In/i },
                    { type: 'expect', role: 'columnheader', name: 'Trạng thái in' },
                ],
            },
        ],
    },

    'BP-008': {
        route: '/planning',
        role: 'Admin',
        setup,
        result: 'Đối chiếu lượng giao trên phiếu nhập chờ duyệt sau gia công.',
        steps: [
            {
                stepIndex: 0,
                file: 'BP-008-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/planning' },
                    applyBlur,
                    { type: 'click', role: 'tab', name: /Nhu cầu GC/i },
                ],
            },
            {
                stepIndex: 1,
                file: 'BP-008-step-02-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    applyBlur,
                    { type: 'click', role: 'tab', name: /Gia Công/i },
                ],
            },
            {
                stepIndex: 2,
                file: 'BP-008-step-03-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    applyBlur,
                    { type: 'custom', fn: async ({ page }) => { await switchInventoryTab(page, /Xuất NPL gia công/i); } },
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-008-step-04-vi.png',
                actions: [
                    { type: 'custom', fn: async ({ page }) => { await switchInventoryTab(page, /Nhập chờ duyệt/i); } },
                    { type: 'scroll', role: 'columnheader', name: 'Tổng SL Giao (PNK)' },
                    { type: 'expect', role: 'columnheader', name: 'Tổng SL Giao (PNK)' },
                ],
            },
        ],
    },

    'BP-009': {
        route: '/qc',
        role: 'Admin',
        setup,
        result: 'Xem phiếu nhập chờ duyệt theo PO sau kiểm tra chất lượng.',
        steps: [
            {
                stepIndex: 0,
                file: 'BP-009-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/qc' },
                    applyBlur,
                    { type: 'click', role: 'button', name: /Tạo QC|Tạo Phiếu QC/i },
                    { type: 'wait', role: 'dialog' },
                ],
            },
            {
                stepIndex: 1,
                file: 'BP-009-step-02-vi.png',
                actions: [
                    { type: 'press', key: 'Escape' },
                    { type: 'click', role: 'tab', name: /Danh sách Phiếu QC/i },
                ],
            },
            {
                stepIndex: 2,
                file: 'BP-009-step-03-vi.png',
                actions: [
                    { type: 'click', role: 'tab', name: /Thống kê NCC/i },
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-009-step-04-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    applyBlur,
                    { type: 'custom', fn: async ({ page }) => { await switchInventoryTab(page, /Nhập chờ duyệt/i); } },
                    { type: 'expect', role: 'columnheader', name: 'PO Liên Quan & Đối Tác' },
                ],
            },
        ],
    },

    'BP-010': {
        route: '/customers',
        role: 'Kinh Doanh',
        setup,
        result: 'Lưu đơn bán đầu tiên với khách hàng và sản phẩm thử.',
        allowSameOriginWrite: true,
        steps: [
            {
                stepIndex: 1,
                file: 'BP-010-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/customers' },
                    applyBlur,
                    { type: 'click', role: 'button', name: /Thêm Mới/i },
                    { type: 'wait', role: 'dialog' },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const dlg = page.getByRole('dialog').last();
                            const inputs = dlg.getByRole('textbox');
                            if (await inputs.first().isVisible().catch(() => false)) {
                                await inputs.first().fill('Khách hàng Test 01');
                            }
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'BP-010-step-02-vi.png',
                actions: [
                    { type: 'press', key: 'Escape' },
                    { type: 'goto', path: '/sales' },
                    applyBlur,
                    { type: 'click', role: 'tab', name: /Leads/i },
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-010-step-03-vi.png',
                actions: [
                    { type: 'click', role: 'tab', name: /Báo Giá/i },
                    { type: 'click', role: 'button', name: /Tạo Báo Giá/i },
                    { type: 'wait', role: 'dialog' },
                ],
            },
            {
                stepIndex: 4,
                file: 'BP-010-step-04-vi.png',
                actions: [
                    { type: 'press', key: 'Escape' },
                    { type: 'goto', path: '/orders' },
                    button(/Tạo Đơn Mới/),
                    { type: 'select', within: 'dialog', label: 'Khách hàng', search: 'Khách hàng Test 01', option: /Khách hàng Test 01/i },
                    { type: 'fill', within: 'dialog', placeholder: 'Nhập ghi chú cho khách hàng...', value: 'Đơn đầu tiên Demo 01' },
                    dialogButton(/Thêm sản phẩm/i),
                    { type: 'custom', fn: async ({ page }) => {
                        // Có 3 kết quả "Sản phẩm Test 01": biến thể Đỏ/Size L (giá 0), SP không phải STANDARD (giá 0) và SP gốc DEMO-TEST-SP-01 (giá > 0).
                        const dlg = page.getByRole('dialog').last();
                        await dlg.locator('table').getByRole('combobox').first().click();
                        await page.keyboard.type('Sản phẩm Test 01', { delay: 20 });
                        const opt = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option[type="STANDARD"]')
                            .filter({ hasText: /^Sản phẩm Test 01$/ }).first();
                        await opt.waitFor({ state: 'visible' });
                        await opt.click();
                        await dlg.locator('table tbody tr').first().getByText(/8,000|8\.000/).first().waitFor();
                    } },
                    dialogButton(/Lưu Thông Tin/i),
                    { type: 'expect', text: 'Tạo đơn hàng thành công' },
                ],
            },
        ],
    },

    'BP-011': {
        route: '/hr',
        role: 'Nhân Sự',
        setup,
        result: 'Tra danh sách tài sản cần đối chiếu khi kết thúc công tác.',
        steps: [
            {
                stepIndex: 1,
                file: 'BP-011-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/hr' },
                    applyBlur,
                    { type: 'click', role: 'button', name: /Thêm nhân viên/i },
                    { type: 'wait', role: 'dialog' },
                    { type: 'fill', within: 'dialog', label: /Họ và tên/i, value: 'Nhân viên Test 09', optional: true },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const dlg = page.getByRole('dialog').last();
                            const name = dlg.getByLabel('Họ và tên', { exact: true });
                            if (await name.isVisible().catch(() => false)) {
                                await name.fill('Nhân viên Test 09');
                                await dlg.getByLabel('SĐT', { exact: true }).fill('0900000009').catch(() => {});
                                await dlg.getByLabel('Phòng ban', { exact: true }).fill('Vận hành Test').catch(() => {});
                            }
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'BP-011-step-02-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const dlg = page.getByRole('dialog').last();
                            const salary = dlg.getByLabel('Lương cơ bản', { exact: true });
                            if (await salary.isVisible().catch(() => false)) {
                                await salary.scrollIntoViewIfNeeded();
                                await salary.fill('8000000');
                            }
                        },
                    },
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-011-step-03-vi.png',
                actions: [
                    { type: 'press', key: 'Escape' },
                    applyBlur,
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const row = page.getByRole('row', { name: /Nhân viên Test/i }).first();
                            await row.waitFor({ state: 'visible' });
                            await row.getByRole('button', { name: /^edit$/i }).click();
                            await page.getByRole('dialog').last().waitFor({ state: 'visible' });
                        },
                    },
                ],
            },
            {
                stepIndex: 4,
                file: 'BP-011-step-04-vi.png',
                actions: [
                    { type: 'press', key: 'Escape' },
                    { type: 'click', role: 'tab', name: /Tài sản/i },
                    applyBlur,
                    { type: 'expect', role: 'columnheader', name: 'Tên tài sản' },
                ],
            },
        ],
    },

    'BP-012': {
        route: '/hr',
        role: 'Admin',
        setup,
        result: 'Kiểm tra quỹ chi cho phiếu lương mẫu đã duyệt, không chi tiền.',
        allowSameOriginWrite: true,
        steps: [
            {
                stepIndex: 0,
                file: 'BP-012-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/hr' },
                    applyBlur,
                    { type: 'click', role: 'tab', name: /Chấm công/i },
                ],
            },
            {
                stepIndex: 1,
                file: 'BP-012-step-02-vi.png',
                actions: [
                    { type: 'click', role: 'tab', name: /Nghỉ phép/i },
                ],
            },
            {
                stepIndex: 2,
                file: 'BP-012-step-03-vi.png',
                actions: [
                    { type: 'click', role: 'tab', name: /Lương/i },
                    applyBlur,
                    { type: 'click', role: 'button', name: /Tạo phiếu lương/i, optional: true },
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-012-step-04-vi.png',
                actions: [
                    { type: 'press', key: 'Escape' },
                    applyBlur,
                    { type: 'custom', fn: async ({ page }) => {
                        const rows = page.getByRole('row', { name: /Nhân viên Test/i });
                        const pay = rows.getByRole('button', { name: /\bChi$/ }).first();
                        if (!await pay.isVisible().catch(() => false)) {
                            await rows.getByRole('button', { name: /^Duyệt$/ }).first().click();
                            const ok = page.locator('.ant-popconfirm:visible button.ant-btn-primary, .ant-modal-confirm-btns button.ant-btn-primary');
                            if (await ok.first().isVisible().catch(() => false)) await ok.first().click();
                        }
                        await pay.click();
                    } },
                    { type: 'expect', within: 'dialog', text: 'Quỹ / Tài khoản chi lương' },
                ],
            },
        ],
    },

    'BP-013': {
        route: '/projects',
        role: 'Admin',
        setup,
        result: 'Sau khi rà soát chi phí, dự án thử hiển thị Hoàn thành.',
        allowSameOriginWrite: true,
        steps: [
            {
                stepIndex: 0,
                file: 'BP-013-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/projects' },
                    applyBlur,
                    { type: 'click', role: 'button', name: /Tạo dự án/i },
                    { type: 'wait', role: 'dialog' },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const dlg = page.getByRole('dialog').last();
                            await dlg.getByLabel('Tên dự án').fill(projectTitle);
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'BP-013-step-02-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const dlg = page.getByRole('dialog').last();
                            await dlg.getByRole('button', { name: 'Lưu' }).click();
                            await page.getByRole('heading', { name: projectTitle, exact: true }).click();
                            await page.getByRole('tab', { name: /^Công việc \(/ }).click();
                            await page.getByRole('button', { name: /Thêm công việc/ }).click();
                        },
                    },
                    applyBlur,
                ],
            },
            {
                stepIndex: 2,
                file: 'BP-013-step-03-vi.png',
                actions: [
                    { type: 'press', key: 'Escape' },
                    { type: 'click', role: 'tab', name: /^Mốc \(/ },
                    applyBlur,
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-013-step-04-vi.png',
                actions: [
                    { type: 'click', role: 'tab', name: /Phân tích chi phí/ },
                    applyBlur,
                    { type: 'wait', text: 'Tổng chi phí (THỰC / DỰ TOÁN)' },
                    button(/Quay lại danh sách dự án/),
                    { type: 'fill', placeholder: 'Tìm dự án...', value: projectTitle },
                    { type: 'custom', fn: async ({ page }) => {
                        await page.locator('label').filter({ has: page.locator('input[value="list"]') }).click();
                    } },
                    { ...button(/ellipsis/i), within: { rowText: projectTitle } },
                    { type: 'click', role: 'menuitem', name: /Chỉnh sửa dự án/ },
                    { type: 'custom', fn: async ({ page }) => {
                        const dlg = page.getByRole('dialog').last();
                        await dlg.locator('.ant-form-item').filter({ hasText: /^Trạng thái/ }).locator('.ant-select-selector').click();
                        await page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option').filter({ hasText: /^Hoàn thành$/ }).click();
                    } },
                    dialogButton(/^Lưu$/),
                    { type: 'expect', within: { rowText: projectTitle }, text: 'Hoàn thành', exact: true },
                ],
            },
        ],
    },

    'BP-014': {
        route: '/marketing',
        role: 'Admin',
        setup,
        result: 'Chốt báo giá mẫu thành đơn hàng, không gửi chiến dịch.',
        allowSameOriginWrite: true,
        steps: [
            {
                stepIndex: 0,
                file: 'BP-014-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/marketing' },
                    applyBlur,
                    { type: 'click', role: 'tab', name: /Phân khúc/i },
                ],
            },
            {
                stepIndex: 1,
                file: 'BP-014-step-02-vi.png',
                actions: [
                    { type: 'click', role: 'tab', name: /Chiến dịch/i },
                    { type: 'click', role: 'button', name: /Tạo Chiến dịch/i },
                    { type: 'wait', role: 'dialog' },
                ],
            },
            {
                stepIndex: 2,
                file: 'BP-014-step-03-vi.png',
                actions: [
                    { type: 'goto', path: '/sales' },
                    applyBlur,
                    { type: 'click', role: 'tab', name: /Leads/i },
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-014-step-04-vi.png',
                actions: [
                    { type: 'click', role: 'tab', name: /Báo Giá/i },
                    { type: 'custom', fn: async ({ page }) => {
                        const quotes = page.getByRole('row', { name: /#BG-\d+-\d+ .*100[.,]000/i });
                        await quotes.getByRole('button', { name: /^check$/i }).first().click();
                        await page.getByText('Xác nhận chốt đơn?', { exact: true }).waitFor();
                        await page.locator('.ant-popconfirm:visible button.ant-btn-primary').click();
                    } },
                    { type: 'expect', text: 'Đã chốt báo giá!' },
                ],
            },
        ],
    },

    'BP-015': {
        route: '/orders',
        role: 'Admin',
        setup,
        result: 'Mở chi tiết đơn bán mẫu để rà soát sản phẩm.',
        steps: [
            {
                stepIndex: 0,
                file: 'BP-015-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/website-products' },
                    applyBlur,
                ],
            },
            {
                stepIndex: 1,
                file: 'BP-015-step-02-vi.png',
                actions: [
                    { type: 'goto', path: '/orders' },
                    applyBlur,
                    { type: 'click', role: 'button', name: /Tạo Đơn Mới/i, optional: true },
                ],
            },
            {
                stepIndex: 2,
                file: 'BP-015-step-03-vi.png',
                actions: [
                    { type: 'press', key: 'Escape' },
                    { type: 'click', role: 'tab', name: /Tất cả/i, optional: true },
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-015-step-04-vi.png',
                actions: [
                    { type: 'custom', fn: async ({ page }) => { await openFirstVisibleOrder(page); } },
                    { type: 'expect', within: 'dialog', role: 'tab', name: /Thông tin & Sản phẩm/ },
                ],
            },
        ],
    },

    'BP-016': {
        route: '/',
        role: 'Admin',
        setup,
        result: 'Đối chiếu đơn mua mẫu trên ERP, không gửi yêu cầu đến Copilot.',
        steps: [
            {
                stepIndex: 0,
                file: 'BP-016-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/' },
                    applyBlur,
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const fab = page.locator('.ant-float-btn').filter({ has: page.locator('.anticon-robot') });
                            await fab.waitFor({ state: 'visible' });
                            await fab.click();
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'BP-016-step-02-vi.png',
                actions: [
                    {
                        type: 'fill',
                        placeholder: /Hỏi ERP4U Copilot/i,
                        value: 'Tóm tắt các đơn mua hàng và đơn bán hàng cần xử lý hôm nay',
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'BP-016-step-03-vi.png',
                actions: [
                    { type: 'goto', path: '/help/AI-009' },
                    applyBlur,
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-016-step-04-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    applyBlur,
                    { type: 'custom', fn: async ({ page }) => { await openFirstVisiblePO(page); } },
                    { type: 'expect', within: 'dialog', role: 'tab', name: /Chi tiết Đơn hàng/ },
                ],
            },
        ],
    },
};
