/**
 * Kịch bản Playwright cho nhóm bài Knowledge Hub Marketing (`marketing.ts`).
 * Chỉ tạo bản nháp chiến dịch (DRAFT); không gửi email/Zalo/SMS.
 */
import { blurSidebarSetup, confirmDialog, pickDropdownOption } from '../scenario-helpers.mjs';

const ROLE = 'Admin';
const step = (id, i, actions, file) => ({
    stepIndex: i,
    file: file ?? `${id}-step-${String(i + 1).padStart(2, '0')}-vi.png`,
    actions,
});
const custom = fn => ({ type: 'custom', fn });

export default {
    'MKT-001': {
        route: '/marketing', role: ROLE, setup: [blurSidebarSetup],
        steps: [
            step('MKT-001', 0, [
                { type: 'goto', path: '/marketing' },
                { type: 'click', role: 'button', name: 'Tạo Chiến dịch' },
                { type: 'wait', role: 'dialog' },
            ]),
            step('MKT-001', 1, [custom(async ({ page }) => {
                const dialog = page.getByRole('dialog').last();
                await dialog.getByRole('textbox').first().fill('Chiến dịch Test 01');
                await dialog.getByRole('combobox').first().click();
                await page.waitForTimeout(300);
                await pickDropdownOption(page, /Email/i);
                await page.waitForTimeout(300);
            })]),
            step('MKT-001', 2, [custom(async ({ page }) => {
                await confirmDialog(page);
                await page.getByText('Tạo chiến dịch thành công').first().waitFor({ state: 'visible', timeout: 4000 }).catch(() => {});
                await page.waitForTimeout(700);
            })]),
        ],
    },

    'MKT-003': {
        route: '/marketing', role: ROLE, setup: [blurSidebarSetup],
        steps: [
            step('MKT-003', 0, [
                { type: 'goto', path: '/marketing' },
                { type: 'click', role: 'tab', name: /Phân khúc/ },
                { type: 'wait', text: /Tên phân khúc/ },
            ]),
            { ...step('MKT-003', 1, [{ type: 'wait', ms: 1500 }]), capture: false },
        ],
    },

    'MKT-019': {
        route: '/social/channels', role: ROLE, setup: [blurSidebarSetup],
        steps: [
            step('MKT-019', 0, [
                { type: 'goto', path: '/social/channels' },
                { type: 'wait', role: 'button', name: /Thêm Kênh/ },
            ], 'MKT-019-step-01-vi.webp'),
            { ...step('MKT-019', 1, [{ type: 'wait', ms: 1500 }], 'MKT-019-step-02-vi.webp'), capture: false },
        ],
    },

    'MKT-020': {
        route: '/social/orders', role: ROLE, setup: [blurSidebarSetup],
        steps: [
            step('MKT-020', 0, [
                { type: 'goto', path: '/social/orders' },
                { type: 'wait', role: 'button', name: /Làm mới/ },
            ], 'MKT-020-step-01-vi.webp'),
            step('MKT-020', 1, [custom(async ({ page }) => {
                const combos = page.getByRole('combobox');
                await combos.first().click();
                await page.waitForTimeout(400);
                await pickDropdownOption(page, /Shopee/i);
                await page.waitForTimeout(500);
            })], 'MKT-020-step-02-vi.webp'),
        ],
    },
};
