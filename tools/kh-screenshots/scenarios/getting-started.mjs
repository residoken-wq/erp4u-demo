/**
 * Kịch bản Playwright cho nhóm bài Knowledge Hub "Bắt đầu" (`gettingStarted.ts`).
 * Chỉ mở màn hình và biểu mẫu để minh họa; không lưu dữ liệu, không gửi email/Zalo.
 * Bỏ qua có chủ đích: GS-003 (/system/settings, có thể chứa khoá), GS-011 (khái niệm, không có TODO ảnh),
 * GS-002 (/activate không có token chỉ hiện lỗi "liên kết không hợp lệ", cần liên kết kích hoạt thật nên không chụp),
 * GS-012 (/subscription chỉ tồn tại khi tenant có gói Cloud; tenant demo trả 403/không có route).
 */
import { gotoBlur } from '../scenario-helpers.mjs';

const step = (articleId, stepIndex, actions, extra = {}) => ({
    stepIndex,
    file: `${articleId}-step-${String(stepIndex).padStart(2, '0')}-vi.png`,
    actions,
    ...extra,
});

async function openAddDialog(page, namePattern) {
    const btn = page.getByRole('button', { name: namePattern }).first();
    await btn.waitFor({ state: 'visible' });
    await btn.click();
    await page.getByRole('dialog').last().waitFor({ state: 'visible' });
    await page.waitForTimeout(400);
}

export default {
    'GS-004': {
        route: '/help',
        role: 'Kinh Doanh',
        steps: [
            { stepIndex: 1, capture: false, actions: gotoBlur('/') },
            step('GS-004', 3, gotoBlur('/help')),
        ],
    },
    'GS-005': {
        route: '/users',
        role: 'Admin',
        steps: [
            { stepIndex: 0, capture: false, actions: gotoBlur('/users') },
            step('GS-005', 2, [
                { type: 'custom', fn: async ({ page }) => { await openAddDialog(page, /Thêm User/i); } },
            ]),
        ],
    },
    'GS-006': {
        route: '/categories',
        role: 'Admin',
        steps: [
            { stepIndex: 0, capture: false, actions: gotoBlur('/categories') },
            step('GS-006', 2, [
                { type: 'custom', fn: async ({ page }) => { await openAddDialog(page, /Thêm Danh Mục/i); } },
            ]),
        ],
    },
    'GS-007': {
        route: '/upload',
        role: 'Admin',
        steps: [
            step('GS-007', 2, gotoBlur('/upload')),
        ],
    },
    'GS-008': {
        route: '/customers',
        role: 'Kinh Doanh',
        steps: [
            { stepIndex: 0, capture: false, actions: gotoBlur('/customers') },
            step('GS-008', 2, [
                { type: 'custom', fn: async ({ page }) => { await openAddDialog(page, /Thêm Mới/i); } },
            ]),
        ],
    },
    'GS-009': {
        route: '/products',
        role: 'Admin',
        steps: [
            { stepIndex: 0, capture: false, actions: gotoBlur('/products') },
            step('GS-009', 2, [
                { type: 'custom', fn: async ({ page }) => { await openAddDialog(page, /Thêm Mới/i); } },
            ]),
        ],
    },
};
