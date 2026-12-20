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

async function openFirstVisibleOrder(page, preferText = /SO-2612-0001|SO-2026-001|DEMO-S02-SO/i) {
    const preferred = page.getByRole('row', { name: preferText }).first();
    const row = (await preferred.isVisible().catch(() => false))
        ? preferred
        : page.getByRole('row').filter({ has: page.getByRole('button') }).nth(1);
    await row.waitFor({ state: 'visible' });
    await row.getByRole('button').first().click();
    await page.getByRole('dialog').last().waitFor({ state: 'visible' });
}

async function openFirstVisiblePO(page, preferText = /DEMO-S07-PO|PO-GC-PFO2|DEMO-S05-PO|PO-/i) {
    const table = page.getByRole('table').first();
    const link = table.locator('a').filter({ hasText: preferText }).first();
    if (await link.isVisible().catch(() => false)) {
        await link.click();
    } else {
        await table.locator('tbody tr a').first().click();
    }
    await page.getByRole('dialog').last().waitFor({ state: 'visible' });
}

async function openFirstPfoCard(page) {
    const kanbanTab = page.getByRole('tab', { name: /Kanban Theo Dõi/i }).first();
    if (await kanbanTab.isVisible().catch(() => false)) {
        await kanbanTab.click();
        await page.waitForTimeout(500);
    }
    const card = page.locator('.ant-tabs-tabpane-active .ant-card').first();
    if (await card.isVisible().catch(() => false)) {
        await card.click();
        await page.getByRole('dialog').last().waitFor({ state: 'visible' }).catch(() => {});
        return true;
    }
    return false;
}

async function switchInventoryTab(page, pattern) {
    await page.waitForTimeout(700);
    const tab = page.getByRole('tab', { name: pattern }).first();
    await tab.waitFor({ state: 'visible' });
    await tab.scrollIntoViewIfNeeded().catch(() => {});
    await tab.click({ force: true });
    await page.waitForTimeout(400);
    if ((await tab.getAttribute('aria-selected')) !== 'true') {
        await tab.click({ force: true });
        await page.waitForTimeout(500);
    }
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

export default {
    'BP-001': {
        route: '/sales',
        role: 'Admin',
        setup,
        steps: [
            {
                stepIndex: 1,
                file: 'BP-001-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/sales' },
                    applyBlur,
                    { type: 'click', role: 'tab', name: /Báo Giá/i },
                    { type: 'wait', ms: 500 },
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
                            await page.waitForTimeout(400);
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
                    { type: 'click', within: 'dialog', role: 'tab', name: /4\. Giao hàng|4\. GH/i },
                    { type: 'click', within: 'dialog', role: 'button', name: /Tạo Phiếu Xuất Kho/i, optional: true },
                    { type: 'wait', ms: 400 },
                ],
            },
            {
                stepIndex: 4,
                file: 'BP-001-step-04-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    applyBlur,
                    { type: 'custom', fn: async ({ page }) => { await switchInventoryTab(page, /Yêu cầu Xuất kho/i); } },
                    { type: 'wait', ms: 400 },
                ],
            },
            {
                stepIndex: 5,
                file: 'BP-001-step-05-vi.png',
                actions: [
                    { type: 'goto', path: '/orders' },
                    applyBlur,
                    { type: 'custom', fn: async ({ page }) => { await openFirstVisibleOrder(page); } },
                    { type: 'click', within: 'dialog', role: 'tab', name: /3\. Thanh toán|3\. TT/i },
                    { type: 'click', within: 'dialog', role: 'button', name: /Thêm thanh toán/i, optional: true },
                    { type: 'wait', ms: 400 },
                ],
            },
        ],
    },

    'BP-002': {
        route: '/purchasing',
        role: 'Admin',
        setup,
        steps: [
            {
                stepIndex: 1,
                file: 'BP-002-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    applyBlur,
                    { type: 'click', role: 'tab', name: /Tổng Hợp Nhu Cầu NPL/i },
                    { type: 'wait', ms: 500 },
                ],
            },
            {
                stepIndex: 2,
                file: 'BP-002-step-02-vi.png',
                actions: [
                    { type: 'click', role: 'tab', name: /Tất cả PO/i },
                    { type: 'wait', ms: 400 },
                    { type: 'custom', fn: async ({ page }) => { await openFirstVisiblePO(page); } },
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-002-step-03-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    applyBlur,
                    { type: 'custom', fn: async ({ page }) => { await switchInventoryTab(page, /Nhập Kho Chờ Duyệt/i); } },
                    { type: 'wait', ms: 400 },
                ],
            },
            {
                stepIndex: 4,
                file: 'BP-002-step-04-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    applyBlur,
                    { type: 'custom', fn: async ({ page }) => { await openFirstVisiblePO(page); } },
                    { type: 'click', within: 'dialog', role: 'tab', name: /Lịch sử thanh toán/i, optional: true },
                    { type: 'click', within: 'dialog', role: 'button', name: /Thêm thanh toán/i, optional: true },
                    { type: 'wait', ms: 400 },
                ],
            },
        ],
    },

    'BP-003': {
        route: '/products',
        role: 'Admin',
        setup,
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
                            const row = page.getByRole('row', { name: /DEMO-S03-SP|DEMO-S04-SP/i }).first();
                            await row.waitFor({ state: 'visible' });
                            await row.getByRole('button', { name: /edit/i }).first().click();
                            const dlg = page.getByRole('dialog').last();
                            await dlg.waitFor({ state: 'visible' });
                            await dlg.getByRole('tab', { name: /BOM/i }).first().click();
                            await page.waitForTimeout(400);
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
                            await page.waitForTimeout(400);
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
                    { type: 'custom', fn: async ({ page }) => { await switchInventoryTab(page, /Nhập Kho Chờ Duyệt/i); } },
                    { type: 'wait', ms: 400 },
                ],
            },
        ],
    },

    'BP-004': {
        route: '/inventory',
        role: 'Quản Lý Kho',
        setup,
        steps: [
            {
                stepIndex: 0,
                file: 'BP-004-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    applyBlur,
                    { type: 'fill', placeholder: /Tìm tên SP \/ SKU/i, value: 'DEMO-TEST-SP', optional: true },
                    { type: 'click', role: 'tab', name: /Nhật Ký GD/i },
                    { type: 'wait', ms: 500 },
                ],
            },
            {
                stepIndex: 1,
                file: 'BP-004-step-02-vi.png',
                actions: [
                    { type: 'click', role: 'tab', name: /Toàn bộ hệ thống/i },
                    { type: 'wait', ms: 400 },
                    { type: 'click', role: 'button', name: /Điều Chỉnh Kho/i },
                    { type: 'wait', role: 'dialog' },
                ],
            },
        ],
    },

    'BP-005': {
        route: '/finance',
        role: 'Kế Toán',
        setup,
        steps: [
            {
                stepIndex: 1,
                file: 'BP-005-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/finance?tab=CASHFLOW' },
                    applyBlur,
                    { type: 'wait', ms: 800 },
                ],
            },
            {
                stepIndex: 2,
                file: 'BP-005-step-02-vi.png',
                actions: [
                    { type: 'goto', path: '/orders' },
                    applyBlur,
                    { type: 'custom', fn: async ({ page }) => { await openFirstVisibleOrder(page, /SO-2026-002|SO-2612-0001/i); } },
                    { type: 'click', within: 'dialog', role: 'tab', name: /3\. Thanh toán|3\. TT/i },
                    { type: 'click', within: 'dialog', role: 'button', name: /Thêm thanh toán/i, optional: true },
                    { type: 'wait', ms: 400 },
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-005-step-03-vi.png',
                actions: [
                    { type: 'goto', path: '/finance?tab=CASHFLOW' },
                    applyBlur,
                    { type: 'wait', ms: 800 },
                ],
            },
        ],
    },

    'BP-006': {
        route: '/finance',
        role: 'Admin',
        setup,
        steps: [
            {
                stepIndex: 1,
                file: 'BP-006-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/finance?tab=CASHFLOW' },
                    applyBlur,
                    { type: 'scroll', direction: 'down' },
                    { type: 'wait', ms: 600 },
                ],
            },
            {
                stepIndex: 2,
                file: 'BP-006-step-02-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    applyBlur,
                    { type: 'custom', fn: async ({ page }) => { await openFirstVisiblePO(page); } },
                    { type: 'click', within: 'dialog', role: 'tab', name: /Lịch sử thanh toán/i, optional: true },
                    { type: 'click', within: 'dialog', role: 'button', name: /Thêm thanh toán/i, optional: true },
                    { type: 'wait', ms: 400 },
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-006-step-03-vi.png',
                actions: [
                    { type: 'press', key: 'Escape' },
                    { type: 'wait', ms: 400 },
                ],
            },
        ],
    },

    'BP-007': {
        route: '/designs',
        role: 'Admin',
        setup,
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
                    { type: 'wait', ms: 500 },
                ],
            },
            {
                stepIndex: 2,
                file: 'BP-007-step-03-vi.png',
                actions: [
                    { type: 'click', role: 'tab', name: /Đơn Thiết Kế/i },
                    { type: 'wait', ms: 400 },
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-007-step-04-vi.png',
                actions: [
                    { type: 'click', role: 'tab', name: /Bảng Gửi Xưởng In/i },
                    { type: 'wait', ms: 500 },
                ],
            },
        ],
    },

    'BP-008': {
        route: '/planning',
        role: 'Admin',
        setup,
        steps: [
            {
                stepIndex: 0,
                file: 'BP-008-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/planning' },
                    applyBlur,
                    { type: 'click', role: 'tab', name: /Nhu cầu GC/i },
                    { type: 'wait', ms: 500 },
                ],
            },
            {
                stepIndex: 1,
                file: 'BP-008-step-02-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    applyBlur,
                    { type: 'click', role: 'tab', name: /Gia Công/i },
                    { type: 'wait', ms: 500 },
                ],
            },
            {
                stepIndex: 2,
                file: 'BP-008-step-03-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    applyBlur,
                    { type: 'custom', fn: async ({ page }) => { await switchInventoryTab(page, /Phiếu Xuất NPL/i); } },
                    { type: 'wait', ms: 400 },
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-008-step-04-vi.png',
                actions: [
                    { type: 'custom', fn: async ({ page }) => { await switchInventoryTab(page, /Nhập Kho Chờ Duyệt/i); } },
                    { type: 'wait', ms: 400 },
                ],
            },
        ],
    },

    'BP-009': {
        route: '/qc',
        role: 'Admin',
        setup,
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
                    { type: 'wait', ms: 500 },
                ],
            },
            {
                stepIndex: 2,
                file: 'BP-009-step-03-vi.png',
                actions: [
                    { type: 'click', role: 'tab', name: /Thống kê NCC/i },
                    { type: 'wait', ms: 500 },
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-009-step-04-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    applyBlur,
                    { type: 'custom', fn: async ({ page }) => { await switchInventoryTab(page, /Nhập Kho Chờ Duyệt/i); } },
                    { type: 'wait', ms: 400 },
                ],
            },
        ],
    },

    'BP-010': {
        route: '/customers',
        role: 'Kinh Doanh',
        setup,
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
                    { type: 'wait', ms: 500 },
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
                    { type: 'wait', ms: 400 },
                ],
            },
        ],
    },

    'BP-011': {
        route: '/hr',
        role: 'Nhân Sự',
        setup,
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
                    { type: 'wait', ms: 400 },
                    applyBlur,
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const row = page.getByRole('row', { name: /Nhân viên Test/i }).first();
                            await row.waitFor({ state: 'visible' });
                            await row.getByRole('button').first().click();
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
                    { type: 'wait', ms: 500 },
                    applyBlur,
                ],
            },
        ],
    },

    'BP-012': {
        route: '/hr',
        role: 'Admin',
        setup,
        steps: [
            {
                stepIndex: 0,
                file: 'BP-012-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/hr' },
                    applyBlur,
                    { type: 'click', role: 'tab', name: /Chấm công/i },
                    { type: 'wait', ms: 600 },
                ],
            },
            {
                stepIndex: 1,
                file: 'BP-012-step-02-vi.png',
                actions: [
                    { type: 'click', role: 'tab', name: /Nghỉ phép/i },
                    { type: 'wait', ms: 500 },
                ],
            },
            {
                stepIndex: 2,
                file: 'BP-012-step-03-vi.png',
                actions: [
                    { type: 'click', role: 'tab', name: /Lương/i },
                    { type: 'wait', ms: 500 },
                    applyBlur,
                    { type: 'click', role: 'button', name: /Tạo phiếu lương/i, optional: true },
                    { type: 'wait', ms: 400 },
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-012-step-04-vi.png',
                actions: [
                    { type: 'press', key: 'Escape' },
                    { type: 'wait', ms: 400 },
                    applyBlur,
                ],
            },
        ],
    },

    'BP-013': {
        route: '/projects',
        role: 'Admin',
        setup,
        steps: [
            {
                stepIndex: 0,
                file: 'BP-013-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/projects' },
                    applyBlur,
                    { type: 'click', role: 'button', name: /New Project/i },
                    { type: 'wait', role: 'dialog' },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const dlg = page.getByRole('dialog').last();
                            const titleInput = dlg.getByLabel(/Project Title/i).first();
                            if (await titleInput.isVisible().catch(() => false)) {
                                await titleInput.fill('Dự án Test 01');
                            }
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
                            await dlg.getByRole('button', { name: /^OK$/i }).click();
                            await page.waitForTimeout(700);
                            const link = page.getByText('Dự án Test 01').first();
                            if (await link.isVisible().catch(() => false)) {
                                await link.click();
                                await page.waitForTimeout(700);
                            }
                            const tasksTab = page.getByRole('tab', { name: /Tasks/i }).first();
                            if (await tasksTab.isVisible().catch(() => false)) {
                                await tasksTab.click();
                                await page.waitForTimeout(400);
                            }
                            const newTaskBtn = page.getByRole('button', { name: /New Task/i }).first();
                            if (await newTaskBtn.isVisible().catch(() => false)) {
                                await newTaskBtn.click();
                                await page.waitForTimeout(400);
                            }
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
                    { type: 'click', role: 'tab', name: /Timeline|Milestones/i, optional: true },
                    { type: 'wait', ms: 400 },
                    applyBlur,
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-013-step-04-vi.png',
                actions: [
                    { type: 'click', role: 'tab', name: /Cost Analysis/i, optional: true },
                    { type: 'wait', ms: 400 },
                    applyBlur,
                ],
            },
        ],
    },

    'BP-014': {
        route: '/marketing',
        role: 'Admin',
        setup,
        steps: [
            {
                stepIndex: 0,
                file: 'BP-014-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/marketing' },
                    applyBlur,
                    { type: 'click', role: 'tab', name: /Phân khúc/i },
                    { type: 'wait', ms: 500 },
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
                    { type: 'wait', ms: 500 },
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-014-step-04-vi.png',
                actions: [
                    { type: 'click', role: 'tab', name: /Báo Giá/i },
                    { type: 'wait', ms: 500 },
                ],
            },
        ],
    },

    'BP-015': {
        route: '/orders',
        role: 'Admin',
        setup,
        steps: [
            {
                stepIndex: 0,
                file: 'BP-015-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/website-products' },
                    applyBlur,
                    { type: 'wait', ms: 500 },
                ],
            },
            {
                stepIndex: 1,
                file: 'BP-015-step-02-vi.png',
                actions: [
                    { type: 'goto', path: '/orders' },
                    applyBlur,
                    { type: 'click', role: 'button', name: /Tạo Đơn Mới/i, optional: true },
                    { type: 'wait', ms: 400 },
                ],
            },
            {
                stepIndex: 2,
                file: 'BP-015-step-03-vi.png',
                actions: [
                    { type: 'press', key: 'Escape' },
                    { type: 'click', role: 'tab', name: /Tất cả/i, optional: true },
                    { type: 'wait', ms: 400 },
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-015-step-04-vi.png',
                actions: [
                    { type: 'custom', fn: async ({ page }) => { await openFirstVisibleOrder(page); } },
                    { type: 'wait', ms: 400 },
                ],
            },
        ],
    },

    'BP-016': {
        route: '/',
        role: 'Admin',
        setup,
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
                            const fab = page.locator('.ant-float-btn').last();
                            await fab.waitFor({ state: 'visible' });
                            await fab.click();
                            await page.waitForTimeout(600);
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
                    { type: 'wait', ms: 400 },
                ],
            },
            {
                stepIndex: 2,
                file: 'BP-016-step-03-vi.png',
                actions: [
                    { type: 'goto', path: '/help/AI-009' },
                    applyBlur,
                    { type: 'wait', ms: 500 },
                ],
            },
            {
                stepIndex: 3,
                file: 'BP-016-step-04-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    applyBlur,
                    { type: 'wait', ms: 500 },
                ],
            },
        ],
    },
};
