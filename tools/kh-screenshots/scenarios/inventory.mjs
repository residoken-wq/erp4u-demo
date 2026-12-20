/**
 * Kịch bản Playwright cho nhóm bài Knowledge Hub Kho (`inventory.ts`).
 * Ưu tiên getByRole / getByText / getByPlaceholder / getByLabel, chỉ dùng dữ liệu giả.
 */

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

async function openTabAndWait(page, tabPattern) {
    const tab = page.getByRole('tab', { name: tabPattern }).first();
    if (await tab.isVisible().catch(() => false)) {
        await tab.scrollIntoViewIfNeeded().catch(() => {});
        await tab.click({ force: true });
        await page.waitForTimeout(350);
        if ((await tab.getAttribute('aria-selected')) === 'true') {
            await page.waitForTimeout(300);
            return;
        }
    }
    const moreBtn = page.locator('.ant-tabs-nav-more:visible').first();
    if (await moreBtn.isVisible().catch(() => false)) {
        await moreBtn.click();
        await page.waitForTimeout(250);
        const menuItem = page.locator('.ant-tabs-dropdown-menu-item').filter({ hasText: tabPattern }).first();
        if (await menuItem.isVisible().catch(() => false)) {
            await menuItem.click();
            await page.waitForTimeout(500);
            return;
        }
    }
    await tab.waitFor({ state: 'visible' });
    await tab.click({ force: true });
    await page.waitForTimeout(500);
}

export default {
    'INV-001': {
        route: '/inventory/warehouses',
        role: 'Quản Lý Kho',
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
                            await dialog.getByLabel(/Mã kho/i).fill(code);
                            await dialog.getByLabel(/Tên kho/i).fill(`Kho Test ${code.slice(-4)}`);
                            await dialog.getByLabel(/Ghi chú/i).fill('Kho mẫu dùng để minh họa hướng dẫn');
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-001-step-02-vi.png',
                actions: [
                    { type: 'click', within: 'dialog', role: 'button', name: /Tạo kho/i },
                    { type: 'wait', ms: 700 },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const row = page.getByRole('row', { name: new RegExp(ctx.shared.whCode, 'i') }).first();
                            await row.waitFor({ state: 'visible' });
                            await row.getByRole('button', { name: /Sửa/i }).click();
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            await dialog.getByLabel(/Ghi chú/i).fill('Kho Test 01 - cập nhật ghi chú');
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'INV-001-step-03-vi.png',
                actions: [
                    { type: 'click', within: 'dialog', role: 'button', name: /Lưu thay đổi/i },
                    { type: 'wait', ms: 600 },
                    {
                        type: 'custom',
                        fn: async ({ page, ctx }) => {
                            const row = page.getByRole('row', { name: new RegExp(ctx.shared.whCode, 'i') }).first();
                            await row.waitFor({ state: 'visible' });
                            const stopBtn = row.getByRole('button', { name: /Ngừng/i });
                            await stopBtn.click();
                            await page.waitForTimeout(300);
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
                        fn: async ({ page }) => {
                            const confirmBtn = page.locator('.ant-popover:not(.ant-popover-hidden)').getByRole('button', { name: /OK|Xác nhận|Ngừng/i }).last();
                            if (await confirmBtn.isVisible().catch(() => false)) {
                                await confirmBtn.click();
                                await page.waitForTimeout(500);
                            }
                            const statusFilter = page.getByRole('combobox').first();
                            if (await statusFilter.isVisible().catch(() => false)) {
                                await statusFilter.click({ force: true });
                                await pickDropdownOption(page, /Ngừng sử dụng|Tất cả/i);
                                await page.waitForTimeout(400);
                            }
                        },
                    },
                ],
            },
        ],
    },

    'INV-004': {
        route: '/inventory/opening-stock',
        role: 'Quản Lý Kho',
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
                        fn: async ({ page }) => {
                            const dialog = page.getByRole('dialog').last();
                            const whCombo = dialog.getByLabel(/Kho áp dụng/i);
                            await whCombo.click({ force: true });
                            await pickDropdownOption(page, /Kho Test 01|KHO_TP/i);
                            await dialog.getByLabel(/Ghi chú phiếu/i).fill('Phiếu tồn đầu kỳ mẫu Test 01');
                            await dialog.getByRole('button', { name: /Thêm dòng/i }).click();
                            await page.waitForTimeout(300);
                            const row = dialog.getByRole('table').getByRole('row').nth(1);
                            const itemCombo = row.getByRole('combobox').nth(1);
                            await itemCombo.click({ force: true });
                            await page.keyboard.type('Sản phẩm Test 01', { delay: 15 });
                            await page.waitForTimeout(300);
                            await pickDropdownOption(page, /Sản phẩm Test 01|DEMO-TEST-SP-01/i);
                            const qtyInput = row.getByRole('spinbutton').first();
                            await qtyInput.fill('10');
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-004-step-02-vi.png',
                actions: [
                    { type: 'click', within: 'dialog', role: 'button', name: /Xem trước đối chiếu/i },
                    { type: 'wait', ms: 700 },
                ],
            },
            {
                stepIndex: 2,
                file: 'INV-004-step-03-vi.png',
                actions: [
                    { type: 'click', within: 'dialog', role: 'button', name: /Lưu phiếu nháp/i },
                    { type: 'wait', ms: 700 },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const btn = page.getByRole('button', { name: /Đối chiếu \/ Chốt/i }).first();
                            if (await btn.isVisible().catch(() => false)) {
                                await btn.click();
                                await page.getByRole('dialog').last().waitFor({ state: 'visible' });
                                await page.waitForTimeout(400);
                            }
                        },
                    },
                ],
            },
        ],
    },

    'INV-005': {
        route: '/inventory',
        role: 'Quản Lý Kho',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-005-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            await openTabAndWait(page, /Toàn bộ hệ thống/i);
                            const search = page.getByPlaceholder(/Tìm|SKU|Mã/i).first();
                            if (await search.isVisible().catch(() => false)) {
                                await search.fill('Test');
                                await page.waitForTimeout(400);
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
                        fn: async ({ page }) => {
                            const search = page.getByPlaceholder(/Tìm|SKU|Mã/i).first();
                            if (await search.isVisible().catch(() => false)) {
                                await search.fill('');
                                await page.waitForTimeout(200);
                            }
                            await openTabAndWait(page, /Kho Nguyên Phụ Liệu/i);
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'INV-005-step-03-vi.png',
                actions: [
                    { type: 'custom', fn: async ({ page }) => { await openTabAndWait(page, /Nhật Ký GD/i); } },
                ],
            },
            {
                stepIndex: 3,
                file: 'INV-005-step-04-vi.png',
                actions: [
                    { type: 'custom', fn: async ({ page }) => { await openTabAndWait(page, /Phiếu Xuất NPL/i); } },
                ],
            },
        ],
    },

    'INV-006': {
        route: '/inventory',
        role: 'Quản Lý Kho',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-006-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            await openTabAndWait(page, /Yêu cầu Xuất kho/i);
                            const expandBtn = page.locator('.ant-tabs-tabpane-active .ant-table-row-expand-icon').first();
                            if (await expandBtn.isVisible().catch(() => false)) {
                                await expandBtn.click();
                                await page.waitForTimeout(400);
                            }
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-006-step-02-vi.png',
                actions: [
                    { type: 'custom', fn: async ({ page }) => { await openTabAndWait(page, /Kho Thành Phẩm/i); } },
                ],
            },
        ],
    },

    'INV-020': {
        route: '/inventory',
        role: 'Quản Lý Kho',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-020-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            await openTabAndWait(page, /Kho Thành Phẩm/i);
                            const row = page.getByRole('row', { name: /DEMO-TEST-SP-05|Sản phẩm Test 05/i }).first();
                            await row.waitFor({ state: 'visible' });
                            const defectBtn = row.getByTitle(/Báo lỗi/i).first();
                            await defectBtn.scrollIntoViewIfNeeded();
                            await defectBtn.hover();
                            await page.waitForTimeout(300);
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
                        fn: async ({ page }) => {
                            const row = page.getByRole('row', { name: /DEMO-TEST-SP-05|Sản phẩm Test 05/i }).first();
                            await row.getByTitle(/Báo lỗi/i).first().click();
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            const qty = dialog.getByRole('spinbutton').first();
                            if (await qty.isVisible().catch(() => false)) {
                                await qty.fill('1');
                            }
                            await page.waitForTimeout(300);
                        },
                    },
                ],
            },
        ],
    },

    'INV-021': {
        route: '/inventory/stocktake',
        role: 'Quản Lý Kho',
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
                        fn: async ({ page }) => {
                            const dialog = page.getByRole('dialog').last();
                            const whCombo = dialog.getByLabel(/Kho kiểm kê/i);
                            await whCombo.click({ force: true });
                            await pickDropdownOption(page, /KHO_NPL|Kho Nguyên Phụ Liệu/i);
                            const scopeCombo = dialog.getByLabel(/Phạm vi kiểm kê/i);
                            await scopeCombo.click({ force: true });
                            await pickDropdownOption(page, /Toàn bộ/i);
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-021-step-02-vi.png',
                actions: [
                    { type: 'click', within: 'dialog', role: 'button', name: /Tạo phiếu & Chụp số sổ/i },
                    { type: 'wait', ms: 1000 },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const openBtn = page.getByRole('button', { name: /Mở|Kiểm đếm|Chi tiết/i }).first();
                            if (await openBtn.isVisible().catch(() => false)) {
                                await openBtn.click();
                                await page.waitForTimeout(500);
                            }
                            const scope = (await page.getByRole('dialog').last().isVisible().catch(() => false))
                                ? page.getByRole('dialog').last()
                                : page;
                            const input = scope.getByRole('spinbutton').first();
                            if (await input.isVisible().catch(() => false)) {
                                await input.fill('8');
                                await page.waitForTimeout(200);
                            }
                            const saveBtn = scope.getByRole('button', { name: /Lưu số đếm/i }).first();
                            if (await saveBtn.isVisible().catch(() => false)) {
                                await saveBtn.click();
                                await page.waitForTimeout(500);
                            }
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
                        fn: async ({ page }) => {
                            const scope = (await page.getByRole('dialog').last().isVisible().catch(() => false))
                                ? page.getByRole('dialog').last()
                                : page;
                            const closeBtn = scope.getByRole('button', { name: /Chốt kiểm kê/i }).first();
                            if (await closeBtn.isVisible().catch(() => false)) {
                                await closeBtn.scrollIntoViewIfNeeded();
                                await closeBtn.hover();
                                await page.waitForTimeout(300);
                            }
                        },
                    },
                ],
            },
            {
                stepIndex: 3,
                file: 'INV-021-step-04-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const dialog = page.getByRole('dialog').last();
                            if (await dialog.isVisible().catch(() => false)) {
                                await page.keyboard.press('Escape');
                                await page.waitForTimeout(400);
                            }
                        },
                    },
                ],
            },
        ],
    },

    'INV-022': {
        route: '/inventory',
        role: 'Quản Lý Kho',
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
                        fn: async ({ page }) => {
                            const dialog = page.getByRole('dialog').last();
                            const whCombo = dialog.getByLabel(/Chọn Kho tác động/i);
                            await whCombo.click({ force: true });
                            await pickDropdownOption(page, /KHO_TP|Kho Thành Phẩm/i);
                            await dialog.getByText(/NHẬP \(\+\)/i).click();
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
                        fn: async ({ page }) => {
                            const dialog = page.getByRole('dialog').last();
                            const itemCombo = dialog.getByLabel(/Mã hàng/i);
                            await itemCombo.click({ force: true });
                            await page.keyboard.type('Sản phẩm Test 01', { delay: 15 });
                            await page.waitForTimeout(300);
                            await pickDropdownOption(page, /Sản phẩm Test 01|DEMO-TEST-SP-01/i);
                            await dialog.getByLabel(/Số lượng/i).fill('1');
                            await dialog.getByLabel(/Mã tham chiếu/i).fill('DC-TEST-01');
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
                        fn: async ({ page }) => {
                            const dialog = page.getByRole('dialog').last();
                            await dialog.getByLabel(/Lý do điều chỉnh/i).fill('Kiểm đếm định kỳ mẫu Test 01');
                            await dialog.getByRole('button', { name: /Xác nhận/i }).click();
                            await page.waitForTimeout(600);
                            await openTabAndWait(page, /Nhật Ký GD/i);
                        },
                    },
                ],
            },
        ],
    },

    'INV-025': {
        route: '/inventory/deliveries',
        role: 'Quản Lý Kho',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-025-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory/deliveries' },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const search = page.getByPlaceholder(/Tìm|SO|vận đơn|khách/i).first();
                            if (await search.isVisible().catch(() => false)) {
                                await search.fill('Khách hàng Test');
                                await page.waitForTimeout(400);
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
                        fn: async ({ page }) => {
                            const row = page.getByRole('row', { name: /DEMO-S06-SO|Khách hàng Test/i }).first();
                            if (await row.isVisible().catch(() => false)) {
                                await row.scrollIntoViewIfNeeded();
                                await row.hover();
                            }
                            await page.waitForTimeout(300);
                        },
                    },
                ],
            },
        ],
    },

    'INV-029': {
        route: '/inventory/samples',
        role: 'Quản Lý Kho',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-029-step-01-vi.webp',
                actions: [
                    { type: 'goto', path: '/inventory/samples' },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            await openTabAndWait(page, /Tồn Kho Hàng Mẫu/i);
                            const search = page.getByPlaceholder(/Tìm kiếm SKU/i).first();
                            if (await search.isVisible().catch(() => false)) {
                                await search.fill('DEMO-S10-MAU');
                                await page.waitForTimeout(300);
                            }
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-029-step-02-vi.webp',
                actions: [
                    { type: 'custom', fn: async ({ page }) => { await openTabAndWait(page, /Lịch sử Nhập\/Xuất Mẫu/i); } },
                ],
            },
        ],
    },

    'INV-007': {
        route: '/orders',
        role: 'Admin',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-007-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/orders' },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const row = page.getByRole('row', { name: /SO-2612-0001|SO-2026-001/i }).first();
                            await row.waitFor({ state: 'visible' });
                            await row.getByRole('button').first().click();
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            const bookBtn = dialog.getByRole('button', { name: /Giữ Kho \(Book\)/i }).first();
                            if (await bookBtn.isVisible().catch(() => false)) {
                                await bookBtn.click();
                                await page.waitForTimeout(500);
                            }
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-007-step-02-vi.png',
                actions: [
                    { type: 'goto', path: '/planning' },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            await openTabAndWait(page, /Booking giữ hàng/i);
                        },
                    },
                ],
            },
        ],
    },

    'INV-008': {
        route: '/planning',
        role: 'Admin',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-008-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/planning' },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            await openTabAndWait(page, /Booking giữ hàng/i);
                            const search = page.getByPlaceholder(/Tìm SKU/i).first();
                            if (await search.isVisible().catch(() => false)) {
                                await search.fill('DEMO');
                                await page.waitForTimeout(300);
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
                        fn: async ({ page }) => {
                            const revertBtn = page.getByRole('button', { name: /Hoàn tác/i }).first();
                            if (await revertBtn.isVisible().catch(() => false)) {
                                await revertBtn.hover();
                            }
                            await page.waitForTimeout(300);
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'INV-008-step-03-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const search = page.getByPlaceholder(/Tìm SKU/i).first();
                            if (await search.isVisible().catch(() => false)) {
                                await search.fill('');
                                await page.waitForTimeout(300);
                            }
                        },
                    },
                ],
            },
        ],
    },

    'INV-009': {
        route: '/purchasing',
        role: 'Admin',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-009-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const row = page.getByRole('row', { name: /PO-GC-|Gia công/i }).first();
                            await row.waitFor({ state: 'visible' });
                            for (const idx of [1, 2, 0]) {
                                const btn = row.getByRole('button').nth(idx);
                                if (!(await btn.isVisible().catch(() => false))) continue;
                                const txt = (await btn.innerText().catch(() => '')).trim();
                                if (/Hủy/i.test(txt)) continue;
                                await btn.click();
                                await page.waitForTimeout(400);
                                if (await page.getByRole('dialog').last().isVisible().catch(() => false)) break;
                            }
                            const dialog = page.getByRole('dialog').last();
                            if (!(await dialog.isVisible().catch(() => false))) {
                                await row.getByText(/PO-GC-/i).first().click();
                                await dialog.waitFor({ state: 'visible' });
                            }
                            const addBtn = dialog.getByRole('button', { name: /Y\/c bổ sung/i }).first();
                            if (await addBtn.isVisible().catch(() => false)) {
                                await addBtn.click();
                                await page.waitForTimeout(400);
                            }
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
                        fn: async ({ page }) => {
                            const dialog = page.getByRole('dialog').last();
                            const spin = dialog.getByRole('spinbutton').first();
                            if (await spin.isVisible().catch(() => false)) {
                                await spin.fill('2');
                            }
                            const note = dialog.getByRole('textbox').first();
                            if (await note.isVisible().catch(() => false)) {
                                await note.fill('Bổ sung NPL mẫu Test 01');
                            }
                            await page.waitForTimeout(300);
                        },
                    },
                ],
            },
        ],
    },

    'INV-010': {
        route: '/purchasing',
        role: 'Admin',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-010-step-00-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    { type: 'custom', fn: async ({ page }) => { await openTabAndWait(page, /Mua NPL/i); } },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-010-step-01-vi.png',
                actions: [
                    { type: 'custom', fn: async ({ page }) => { await openTabAndWait(page, /Tổng Hợp Nhu Cầu NPL/i); } },
                ],
            },
            {
                stepIndex: 2,
                file: 'INV-010-step-02-vi.png',
                actions: [
                    { type: 'custom', fn: async ({ page }) => { await openTabAndWait(page, /PO Gộp/i); } },
                ],
            },
            {
                stepIndex: 3,
                file: 'INV-010-step-03-vi.png',
                actions: [
                    { type: 'goto', path: '/planning' },
                    { type: 'custom', fn: async ({ page }) => { await openTabAndWait(page, /Nhu cầu NPL/i); } },
                ],
            },
        ],
    },

    'INV-011': {
        route: '/purchasing',
        role: 'Admin',
        setup: [
            {
                type: 'custom',
                fn: async ({ page, ctx }) => {
                    await page.goto(new URL('/purchasing', ctx.base).href, { waitUntil: 'domcontentloaded' });
                    const pos = await page.evaluate(async () => {
                        const token = localStorage.getItem('token') || localStorage.getItem('access_token');
                        const headers = token ? { Authorization: `Bearer ${token}` } : {};
                        const res = await fetch('/api/purchasing', { headers });
                        return res.ok ? res.json() : [];
                    });
                    const list = Array.isArray(pos) ? pos : (pos?.data ?? pos?.items ?? []);
                    const match = list.find(p => p?.po_code === 'DEMO-S07-PO') || list.find(p => p?.uuid);
                    ctx.shared.poPortalPath = match?.uuid ? `/portal/po/${match.uuid}` : null;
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
                        fn: async ({ page }) => {
                            const poLink = page.getByText(/DEMO-S07-PO/i).first();
                            await poLink.waitFor({ state: 'visible' });
                            await poLink.click();
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            await dialog.getByRole('button', { name: /Copy Link Portal/i }).hover();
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
                            if (!ctx.shared.poPortalPath) throw new Error('Không tìm thấy uuid PO Portal.');
                            await page.goto(new URL(ctx.shared.poPortalPath, ctx.base).href, { waitUntil: 'domcontentloaded' });
                            await settle();
                        },
                    },
                ],
            },
        ],
    },

    'INV-012': {
        route: '/purchasing',
        role: 'Admin',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-012-step-00-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    { type: 'custom', fn: async ({ page }) => { await openTabAndWait(page, /Tất cả PO/i); } },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-012-step-01-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const poLink = page.getByText(/DEMO-S07-PO/i).first();
                            await poLink.waitFor({ state: 'visible' });
                            await poLink.click();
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
                    { type: 'wait', ms: 400 },
                ],
            },
            {
                stepIndex: 3,
                file: 'INV-012-step-03-vi.png',
                actions: [
                    { type: 'hover', within: 'dialog', role: 'button', name: /Hủy PO/i },
                ],
            },
            {
                stepIndex: 4,
                file: 'INV-012-step-04-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const dialog = page.getByRole('dialog').last();
                            const btn = dialog.getByRole('button', { name: /Đóng PO giao thiếu/i }).first();
                            if (await btn.isVisible().catch(() => false)) {
                                await btn.click();
                                await page.waitForTimeout(400);
                            }
                        },
                    },
                ],
            },
            {
                stepIndex: 5,
                file: 'INV-012-step-05-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const dialogs = page.getByRole('dialog');
                            if ((await dialogs.count()) > 1) {
                                await page.keyboard.press('Escape');
                                await page.waitForTimeout(300);
                            }
                        },
                    },
                ],
            },
        ],
    },

    'INV-013': {
        route: '/purchasing',
        role: 'Admin',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-013-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const poLink = page.getByText(/DEMO-S07-PO/i).first();
                            await poLink.waitFor({ state: 'visible' });
                            await poLink.click();
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            await dialog.getByRole('tab', { name: /Quản lý Giao hàng/i }).click();
                            await page.waitForTimeout(400);
                            const createBtn = dialog.getByRole('button', { name: /Tạo Phiếu Kho/i }).first();
                            if (await createBtn.isEnabled().catch(() => false)) {
                                await createBtn.hover();
                            }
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
                        fn: async ({ page }) => {
                            await openTabAndWait(page, /Nhập Kho Chờ Duyệt/i);
                            const importBtn = page.getByRole('button', { name: /Nhập Kho/i }).first();
                            if (await importBtn.isVisible().catch(() => false)) {
                                await importBtn.click();
                                await page.getByRole('dialog').last().waitFor({ state: 'visible' });
                            }
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'INV-013-step-03-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const poLink = page.getByText(/DEMO-S07-PO/i).first();
                            await poLink.waitFor({ state: 'visible' });
                            await poLink.click();
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            await dialog.getByRole('tab', { name: /Quản lý Giao hàng/i }).click();
                            await page.waitForTimeout(400);
                        },
                    },
                ],
            },
        ],
    },

    'INV-018': {
        route: '/purchasing',
        role: 'Admin',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-018-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const poLink = page.getByText(/PO-GC-/i).first();
                            await poLink.waitFor({ state: 'visible' });
                            await poLink.click();
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            const btpTab = dialog.getByRole('tab', { name: /Bán thành phẩm/i }).first();
                            if (await btpTab.isVisible().catch(() => false)) {
                                await btpTab.click();
                                await page.waitForTimeout(300);
                            }
                            const createBtn = dialog.getByRole('button', { name: /Tạo Phiếu Kho/i }).first();
                            if (await createBtn.isVisible().catch(() => false)) {
                                await createBtn.hover();
                            }
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-018-step-02-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    { type: 'custom', fn: async ({ page }) => { await openTabAndWait(page, /Nhập Kho Chờ Duyệt/i); } },
                ],
            },
        ],
    },

    'INV-026': {
        route: '/orders',
        role: 'Admin',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-026-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/orders' },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const row = page.getByRole('row', { name: /SO-2612-0001|SO-2026-001/i }).first();
                            await row.waitFor({ state: 'visible' });
                            await row.getByRole('button').first().click();
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            await dialog.getByRole('tab', { name: /4\. Giao hàng/i }).click({ force: true });
                            await page.waitForTimeout(600);
                            const existingRow = dialog.locator('.ant-tabs-tabpane-active tbody tr').first();
                            if (!(await existingRow.isVisible().catch(() => false))) {
                                const createBtn = dialog.getByRole('button', { name: /Tạo Phiếu Xuất Kho/i }).first();
                                if (await createBtn.isVisible().catch(() => false)) {
                                    await createBtn.click();
                                    await page.waitForTimeout(400);
                                    const modal = page.getByRole('dialog').last();
                                    const carrierCombo = modal.getByRole('combobox').first();
                                    if (await carrierCombo.isVisible().catch(() => false)) {
                                        await carrierCombo.click({ force: true });
                                        await pickDropdownOption(page, /GHTK|Giao Hàng Tiết Kiệm/i);
                                    }
                                    const okBtn = modal.getByRole('button', { name: /OK|Tạo|Lưu/i }).last();
                                    if (await okBtn.isVisible().catch(() => false)) {
                                        await okBtn.click();
                                        await page.waitForTimeout(700);
                                    }
                                }
                            }
                            await dialog.getByRole('tab', { name: /4\. Giao hàng/i }).click({ force: true });
                            await page.waitForTimeout(400);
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
                        fn: async ({ page }) => {
                            const dialog = page.getByRole('dialog').last();
                            const delivRow = dialog.locator('.ant-tabs-tabpane-active tbody tr:not(.ant-table-placeholder)').first();
                            if (await delivRow.isVisible().catch(() => false)) {
                                const moreBtn = delivRow.getByRole('button').last();
                                if (await moreBtn.isVisible().catch(() => false)) {
                                    await moreBtn.click();
                                    await page.waitForTimeout(350);
                                }
                            }
                        },
                    },
                ],
            },
        ],
    },

    'INV-019': {
        route: '/inventory',
        role: 'Quản Lý Kho',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-019-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            await openTabAndWait(page, /Yêu cầu Xuất kho/i);
                            const expandBtn = page.locator('.ant-tabs-tabpane-active .ant-table-row-expand-icon').first();
                            if (await expandBtn.isVisible().catch(() => false)) {
                                await expandBtn.click();
                                await page.waitForTimeout(400);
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
                        fn: async ({ page }) => {
                            const shipBtn = page.locator('.ant-tabs-tabpane-active').getByRole('button', { name: /Xuất Kho/i }).first();
                            if (await shipBtn.isVisible().catch(() => false)) {
                                await shipBtn.click();
                                await page.waitForTimeout(400);
                            } else {
                                await openTabAndWait(page, /Phiếu Xuất kho/i);
                            }
                        },
                    },
                ],
            },
        ],
    },

    'INV-027': {
        route: '/orders',
        role: 'Admin',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-027-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/orders' },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const row = page.getByRole('row', { name: /DEMO-S02-SO|DEMO-S06-SO/i }).first();
                            await row.waitFor({ state: 'visible' });
                            await row.getByRole('button').first().click();
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            await dialog.getByRole('tab', { name: /4\. Giao hàng/i }).click();
                            await page.waitForTimeout(500);
                            const menuBtn = dialog.getByRole('table').getByRole('button').last();
                            if (await menuBtn.isVisible().catch(() => false)) {
                                await menuBtn.click();
                                await page.waitForTimeout(300);
                            }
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
                        fn: async ({ page }) => {
                            const lalamoveItem = page.getByText(/Đặt xe Lalamove/i).first();
                            if (await lalamoveItem.isVisible().catch(() => false)) {
                                await lalamoveItem.click();
                                await page.getByRole('dialog').last().waitFor({ state: 'visible' });
                                await page.waitForTimeout(400);
                            }
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'INV-027-step-03-vi.png',
                actions: [
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const dialog = page.getByRole('dialog').last();
                            const quoteBtn = dialog.getByRole('button', { name: /Lấy tọa độ|Xác nhận Đặt Xe/i }).first();
                            if (await quoteBtn.isVisible().catch(() => false)) {
                                await quoteBtn.hover();
                            }
                            await page.waitForTimeout(300);
                        },
                    },
                ],
            },
        ],
    },

    'INV-023': {
        route: '/purchasing',
        role: 'Admin',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-023-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const poLink = page.getByText(/DEMO-S07-PO/i).first();
                            await poLink.waitFor({ state: 'visible' });
                            await poLink.click();
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            await dialog.getByRole('tab', { name: /Quản lý Giao hàng/i }).click();
                            await page.waitForTimeout(400);
                            const retBtn = dialog.getByRole('button', { name: /Trả hàng NCC/i }).first();
                            if (await retBtn.isEnabled().catch(() => false)) {
                                await retBtn.click();
                                await page.waitForTimeout(400);
                            }
                        },
                    },
                ],
            },
            {
                stepIndex: 1,
                file: 'INV-023-step-02-vi.png',
                actions: [
                    { type: 'goto', path: '/purchasing' },
                    { type: 'custom', fn: async ({ page }) => { await openTabAndWait(page, /Trả hàng NCC/i); } },
                ],
            },
            {
                stepIndex: 2,
                file: 'INV-023-step-03-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            await openTabAndWait(page, /Trả hàng NCC/i);
                            const statusSelect = page.locator('.ant-tabs-tabpane-active').getByRole('combobox').first();
                            if (await statusSelect.isVisible().catch(() => false)) {
                                await statusSelect.click({ force: true });
                                await pickDropdownOption(page, /Tất cả/i);
                                await page.waitForTimeout(400);
                            }
                        },
                    },
                ],
            },
            {
                stepIndex: 3,
                file: 'INV-023-step-04-vi.png',
                actions: [
                    { type: 'goto', path: '/finance' },
                    { type: 'custom', fn: async ({ page }) => { await openTabAndWait(page, /Trả hàng NCC/i); } },
                ],
            },
        ],
    },

    'INV-024': {
        route: '/orders',
        role: 'Admin',
        steps: [
            {
                stepIndex: 0,
                file: 'INV-024-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/orders' },
                    {
                        type: 'custom',
                        fn: async ({ page }) => {
                            const row = page.getByRole('row', { name: /DEMO-S02-SO|DEMO-S06-SO/i }).first();
                            await row.waitFor({ state: 'visible' });
                            await row.getByRole('button').first().click();
                            const dialog = page.getByRole('dialog').last();
                            await dialog.waitFor({ state: 'visible' });
                            const retBtn = dialog.getByRole('button', { name: /Khách trả hàng/i }).first();
                            if (await retBtn.isVisible().catch(() => false)) {
                                await retBtn.click();
                                await page.getByRole('dialog').last().waitFor({ state: 'visible' });
                                await page.waitForTimeout(400);
                            }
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
                        fn: async ({ page }) => {
                            const dialog = page.getByRole('dialog').last();
                            const reason = dialog.getByRole('textbox').first();
                            if (await reason.isVisible().catch(() => false)) {
                                await reason.fill('Khách hàng Test 02 đổi kích thước');
                            }
                            await page.waitForTimeout(300);
                        },
                    },
                ],
            },
            {
                stepIndex: 2,
                file: 'INV-024-step-03-vi.png',
                actions: [
                    { type: 'goto', path: '/orders' },
                    { type: 'custom', fn: async ({ page }) => { await openTabAndWait(page, /Phiếu trả hàng/i); } },
                ],
            },
            {
                stepIndex: 3,
                file: 'INV-024-step-04-vi.png',
                actions: [
                    { type: 'goto', path: '/inventory' },
                    { type: 'custom', fn: async ({ page }) => { await openTabAndWait(page, /Hàng Khách Trả/i); } },
                ],
            },
            {
                stepIndex: 4,
                file: 'INV-024-step-05-vi.png',
                actions: [
                    { type: 'goto', path: '/finance' },
                    { type: 'custom', fn: async ({ page }) => { await openTabAndWait(page, /Hàng Khách Trả/i); } },
                ],
            },
        ],
    },
};
