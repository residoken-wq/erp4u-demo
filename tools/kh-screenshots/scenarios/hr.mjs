/**
 * Kịch bản Playwright cho nhóm bài Knowledge Hub Nhân sự (`hr.ts`).
 * Chỉ dùng dữ liệu giả (Nhân viên Test/Demo). Các biểu mẫu tạo mới chỉ điền để chụp rồi đóng,
 * không lưu. Đơn nghỉ phép Chờ duyệt (HR-011) cần tạo sẵn một lần trên tenant demo.
 * Sidebar và cột "Lương CB" được làm mờ trước mỗi lần chụp.
 */

const ROLE = 'Nhân Sự';
const HR = { type: 'goto', path: '/hr' };

const tabByName = (name) => ({ type: 'click', role: 'tab', name: new RegExp(` ${name}$`) });

/** Làm mờ sidebar và cột lương trong mọi bảng. Gọi lại sau mỗi lần điều hướng/đổi tab. */
async function maskSensitive(page) {
    await page.evaluate(() => {
        if (!document.getElementById('kh-mask-style')) {
            const style = document.createElement('style');
            style.id = 'kh-mask-style';
            style.textContent = '.ant-layout-sider { filter: blur(7px) !important; }'
                + ' .kh-blur { filter: blur(6px) !important; }';
            document.head.appendChild(style);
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
    });
}

const mask = { type: 'custom', fn: async ({ page }) => { await maskSensitive(page); } };

/** Mỗi bước kết thúc bằng thao tác làm mờ để ảnh chụp luôn an toàn. */
function step(index, id, actions) {
    return {
        stepIndex: index,
        file: `${id}-step-${String(index + 1).padStart(2, '0')}-vi.png`,
        actions: [...actions, mask],
    };
}

const quiet = (index, actions) => ({ stepIndex: index, capture: false, actions });

async function pickOption(page, pattern) {
    const dropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last();
    await dropdown.waitFor({ state: 'visible' });
    await dropdown.locator('.ant-select-item-option').filter({ hasText: pattern }).first().click();
}

async function selectInDialog(page, label, pattern) {
    const dialog = page.getByRole('dialog').last();
    await dialog.getByLabel(label, { exact: true }).first().click({ force: true });
    await page.waitForTimeout(250);
    await pickOption(page, pattern);
}

async function openDialogByButton(page, name) {
    await page.getByRole('button', { name }).locator('visible=true').first().click();
    await page.getByRole('dialog').last().waitFor({ state: 'visible' });
    await page.waitForTimeout(400);
}

async function closeDialog(page) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
}

async function pickAttendanceEmployee(page, name = 'Nhân viên Test 01') {
    await page.getByText(name, { exact: true }).locator('visible=true').first().click();
    await page.waitForTimeout(1500);
}

async function showAttendanceList(page) {
    await page.locator('.ant-segmented-item, .ant-radio-button-wrapper').filter({ has: page.locator('.anticon-unordered-list, .anticon-bars') }).first().click();
    await page.waitForTimeout(1000);
}

async function searchPayroll(page, value = 'Nhân viên Test 01') {
    const box = page.getByPlaceholder('Tìm tên nhân viên...').locator('visible=true').first();
    await box.fill(value);
    await page.waitForTimeout(1200);
}

const openAttendance = [HR, tabByName('Chấm công'), { type: 'custom', fn: async ({ page }) => { await pickAttendanceEmployee(page); } }];
const openAttendanceList = [...openAttendance, { type: 'custom', fn: async ({ page }) => { await showAttendanceList(page); } }];
const openLeave = [HR, tabByName('Nghỉ phép'), { type: 'wait', ms: 800 }];
const openPayroll = [HR, tabByName('Lương'), { type: 'wait', ms: 800 }];

async function fillDateInDialog(page, label, value) {
    const input = page.getByRole('dialog').last().getByLabel(label, { exact: true }).first();
    await input.click();
    await input.fill(value);
    await input.press('Enter');
    await page.waitForTimeout(250);
}

export default {
    'HR-001': {
        route: '/hr',
        role: ROLE,
        steps: [
            step(0, 'HR-001', [
                HR,
                { type: 'custom', fn: async ({ page }) => { await openDialogByButton(page, /Thêm nhân viên/); } },
            ]),
            step(1, 'HR-001', [
                {
                    type: 'custom',
                    fn: async ({ page }) => {
                        const dialog = page.getByRole('dialog').last();
                        await dialog.getByLabel('Họ và tên', { exact: true }).fill('Nhân viên Test 09');
                        await dialog.getByLabel('SĐT', { exact: true }).fill('0900000009');
                        await dialog.getByLabel('Phòng ban', { exact: true }).fill('Vận hành Test');
                        await dialog.getByLabel('Chức vụ', { exact: true }).fill('Nhân viên Test');
                        await page.waitForTimeout(300);
                    },
                },
            ]),
            quiet(2, [{ type: 'custom', fn: async ({ page }) => { await closeDialog(page); } }]),
        ],
    },

    'HR-006': {
        route: '/hr',
        role: ROLE,
        steps: [
            step(0, 'HR-006', [
                HR, tabByName('Ca'),
                { type: 'custom', fn: async ({ page }) => { await openDialogByButton(page, /Thêm ca làm việc/); } },
            ]),
            step(1, 'HR-006', [
                {
                    type: 'custom',
                    fn: async ({ page }) => {
                        const dialog = page.getByRole('dialog').last();
                        await dialog.getByLabel('Tên ca', { exact: true }).fill('Ca Test 01');
                        await dialog.getByLabel('Mã ca', { exact: true }).fill('CA-TEST-01');
                        await fillDateInDialog(page, 'Giờ bắt đầu', '08:00');
                        await fillDateInDialog(page, 'Giờ kết thúc', '17:00');
                        await page.waitForTimeout(300);
                    },
                },
            ]),
            step(2, 'HR-006', [{ type: 'custom', fn: async ({ page }) => { await closeDialog(page); } }]),
        ],
    },

    'HR-007': {
        route: '/hr',
        role: ROLE,
        steps: [
            step(0, 'HR-007', [...openAttendance, { type: 'hover', role: 'button', name: /CHECK IN/ }]),
            step(1, 'HR-007', [
                { type: 'hover', role: 'button', name: /CHECK OUT/ },
                { type: 'custom', fn: async ({ page }) => { await showAttendanceList(page); } },
            ]),
        ],
    },

    'HR-008': {
        route: '/hr',
        role: ROLE,
        steps: [
            step(0, 'HR-008', openAttendanceList),
            step(1, 'HR-008', [
                { type: 'custom', fn: async ({ page }) => { await openDialogByButton(page, /Tạo thủ công/); } },
                {
                    type: 'custom',
                    fn: async ({ page }) => {
                        await selectInDialog(page, 'Nhân viên', /Nhân viên Test 01/);
                        await fillDateInDialog(page, 'Ngày', '15/12/2026');
                    },
                },
            ]),
        ],
    },

    'HR-009': {
        route: '/hr',
        role: ROLE,
        steps: [
            step(0, 'HR-009', openAttendanceList),
            step(1, 'HR-009', [
                {
                    type: 'custom',
                    fn: async ({ page }) => {
                        await page.locator('tbody tr button:has(.anticon-edit)').locator('visible=true').first().click();
                        await page.getByRole('dialog').last().waitFor({ state: 'visible' });
                        await page.waitForTimeout(400);
                    },
                },
            ]),
        ],
    },

    'HR-010': {
        route: '/hr',
        role: ROLE,
        steps: [
            step(0, 'HR-010', [
                ...openLeave,
                { type: 'custom', fn: async ({ page }) => { await openDialogByButton(page, /Đăng ký nghỉ phép/); } },
                { type: 'custom', fn: async ({ page }) => { await selectInDialog(page, 'Nhân viên', /Nhân viên Test 02/); } },
            ]),
            step(1, 'HR-010', [
                {
                    type: 'custom',
                    fn: async ({ page }) => {
                        await fillDateInDialog(page, 'Từ ngày', '28/12/2026');
                        await fillDateInDialog(page, 'Đến ngày', '28/12/2026');
                        await page.getByRole('dialog').last().getByLabel('Lý do', { exact: true }).fill('DEMO-KH Nghỉ phép Test');
                    },
                },
            ]),
        ],
    },

    'HR-011': {
        route: '/hr',
        role: ROLE,
        steps: [
            step(0, 'HR-011', openLeave),
            step(1, 'HR-011', [
                {
                    type: 'custom',
                    fn: async ({ page }) => {
                        const row = page.getByRole('row').filter({ hasText: /Chờ duyệt/ }).first();
                        if (await row.isVisible().catch(() => false)) {
                            await row.getByRole('button', { name: /Duyệt/ }).first().hover().catch(() => {});
                        }
                    },
                },
            ]),
        ],
    },

    'HR-012': {
        route: '/hr',
        role: ROLE,
        steps: [
            step(0, 'HR-012', [
                ...openLeave,
                { type: 'custom', fn: async ({ page }) => {
                    await page.locator('.ant-select:visible').first().click();
                    await page.waitForTimeout(300);
                } },
            ]),
            step(1, 'HR-012', [
                { type: 'custom', fn: async ({ page }) => {
                    await pickOption(page, /Nhân viên Test 01/);
                    await page.waitForTimeout(1200);
                } },
            ]),
        ],
    },

    'HR-016': {
        route: '/hr',
        role: ROLE,
        steps: [
            step(0, 'HR-016', [
                ...openPayroll,
                { type: 'custom', fn: async ({ page }) => { await openDialogByButton(page, /Tạo phiếu lương/); } },
                { type: 'custom', fn: async ({ page }) => { await selectInDialog(page, 'Nhân viên', /Nhân viên Test 03/); } },
            ]),
            step(1, 'HR-016', [{ type: 'wait', ms: 800 }]),
            step(2, 'HR-016', [{ type: 'custom', fn: async ({ page }) => { await closeDialog(page); } }]),
        ],
    },

    'HR-017': {
        route: '/hr',
        role: ROLE,
        steps: [
            step(0, 'HR-017', [
                ...openPayroll,
                { type: 'custom', fn: async ({ page }) => { await searchPayroll(page); } },
            ]),
            step(1, 'HR-017', [
                { type: 'hover', role: 'button', name: 'Xem' },
            ]),
        ],
    },

    'HR-019': {
        route: '/hr',
        role: ROLE,
        steps: [
            step(0, 'HR-019', [
                ...openPayroll,
                { type: 'custom', fn: async ({ page }) => { await searchPayroll(page); } },
            ]),
            step(1, 'HR-019', [
                { type: 'custom', fn: async ({ page }) => {
                    await page.getByRole('button', { name: 'Xem' }).locator('visible=true').first().click();
                    await page.getByRole('dialog').last().waitFor({ state: 'visible' });
                    await page.waitForTimeout(500);
                } },
            ]),
        ],
    },

    'HR-020': {
        route: '/hr',
        role: ROLE,
        steps: [
            step(0, 'HR-020', [
                HR, tabByName('Tuyển Dụng'),
                { type: 'custom', fn: async ({ page }) => { await openDialogByButton(page, /Tạo JD Mới/); } },
            ]),
            step(1, 'HR-020', [
                { type: 'custom', fn: async ({ page }) => {
                    const dialog = page.getByRole('dialog').last();
                    await dialog.getByLabel('Tiêu đề JD', { exact: true }).fill('Vị trí Test 01');
                    await dialog.getByLabel('Đường dẫn (Slug)', { exact: false }).first().fill('vi-tri-test-01');
                    await page.waitForTimeout(300);
                } },
            ]),
        ],
    },

    'HR-021': {
        route: '/hr',
        role: ROLE,
        steps: [
            step(0, 'HR-021', [
                HR, tabByName('Tuyển Dụng'),
                { type: 'click', role: 'tab', name: /Ứng Viên/ },
                { type: 'wait', ms: 1000 },
            ]),
        ],
    },

    'HR-023': {
        route: '/hr',
        role: ROLE,
        steps: [
            step(0, 'HR-023', [
                HR, tabByName('Đánh giá 360'),
                { type: 'click', role: 'tab', name: /Đợt đánh giá 360/ },
                { type: 'wait', ms: 800 },
                { type: 'custom', fn: async ({ page }) => { await openDialogByButton(page, /Tạo đợt đánh giá/); } },
                { type: 'custom', fn: async ({ page }) => {
                    await page.getByRole('dialog').last().getByLabel('Tên đợt đánh giá', { exact: true }).fill('Đợt đánh giá Test 01');
                } },
            ]),
            step(1, 'HR-023', [{ type: 'custom', fn: async ({ page }) => { await closeDialog(page); } }]),
        ],
    },

    // Chưa có dữ liệu ứng viên trên tenant demo: chỉ ghi video, không chụp ảnh.
    'HR-026': {
        route: '/hr',
        role: ROLE,
        steps: [
            quiet(0, [
                HR, tabByName('Tuyển Dụng'),
                { type: 'click', role: 'tab', name: /Ứng Viên/ },
                { type: 'wait', ms: 2500 },
                mask,
            ]),
        ],
    },
};
