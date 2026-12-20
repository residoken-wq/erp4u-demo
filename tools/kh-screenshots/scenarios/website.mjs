/**
 * Kịch bản Playwright cho nhóm bài Knowledge Hub Website (`website.ts`).
 * Chỉ dùng dữ liệu giả. Bài chỉ có API (không có màn hình quản trị) quay video mở chính bài hướng dẫn,
 * không chụp ảnh. Không chạm /system/settings, không publish, không gửi email.
 */

async function blurSidebar({ page }) {
    await page.addStyleTag({
        content: '.ant-layout-sider, aside { filter: blur(7px) !important; }',
    });
}

async function searchProduct({ page, settle }) {
    const box = page.getByPlaceholder('Tìm kiếm...').first();
    await box.waitFor({ state: 'visible' });
    await box.fill('Test 01');
    await page.waitForTimeout(500);
    await settle();
}

async function toggleFirstSwitch({ page, settle }) {
    const sw = page.getByRole('switch').first();
    await sw.waitFor({ state: 'visible' });
    await sw.click();
    await page.getByText(/Đã hiển thị trên website|Đã ẩn khỏi website/).first().waitFor({ state: 'visible' }).catch(() => {});
    await page.waitForTimeout(400);
    await settle();
}

async function editFirstNumber({ page, settle }, index, value) {
    const input = page.getByRole('spinbutton').nth(index);
    await input.waitFor({ state: 'visible' });
    await input.scrollIntoViewIfNeeded().catch(() => {});
    await input.click();
    await input.fill(String(value));
    await page.keyboard.press('Tab');
    await page.waitForTimeout(700);
    await settle();
}

const goProducts = { type: 'goto', path: '/website-products' };
const blur = { type: 'custom', fn: blurSidebar };

/** Bài chỉ có API: quay video đọc bài hướng dẫn, cuộn qua các bước. */
function apiArticle(id) {
    return {
        route: `/help/${id}`,
        role: 'Admin',
        steps: [
            {
                stepIndex: 0,
                capture: false,
                actions: [
                    { type: 'goto', path: `/help/${id}` },
                    { type: 'wait', ms: 1500 },
                    { type: 'scroll', direction: 'down' },
                    { type: 'wait', ms: 1500 },
                    { type: 'scroll', direction: 'down' },
                    { type: 'wait', ms: 1500 },
                ],
            },
        ],
    };
}

export default {
    'WEB-001': apiArticle('WEB-001'),
    'WEB-002': apiArticle('WEB-002'),
    'WEB-003': apiArticle('WEB-003'),
    'WEB-004': apiArticle('WEB-004'),
    'WEB-005': apiArticle('WEB-005'),
    'WEB-006': apiArticle('WEB-006'),
    'WEB-007': apiArticle('WEB-007'),
    'WEB-010': apiArticle('WEB-010'),
    'WEB-012': apiArticle('WEB-012'),
    'WEB-013': apiArticle('WEB-013'),

    'WEB-008': {
        route: '/website-products',
        role: 'Admin',
        steps: [
            {
                stepIndex: 0,
                file: 'WEB-008-step-01-vi.png',
                actions: [goProducts, blur, { type: 'custom', fn: searchProduct }],
            },
            {
                stepIndex: 1,
                file: 'WEB-008-step-02-vi.png',
                actions: [{ type: 'custom', fn: toggleFirstSwitch }],
            },
            {
                stepIndex: 2,
                capture: false,
                actions: [{ type: 'click', role: 'button', name: /Lọc: Đang hiển thị/ }, { type: 'wait', ms: 800 }],
            },
        ],
    },

    'WEB-009': {
        route: '/website-products',
        role: 'Admin',
        steps: [
            {
                stepIndex: 0,
                file: 'WEB-009-step-01-vi.png',
                actions: [
                    goProducts, blur,
                    { type: 'custom', fn: searchProduct },
                    { type: 'custom', fn: ctx => editFirstNumber(ctx, 0, 120000) },
                ],
            },
            {
                stepIndex: 1,
                file: 'WEB-009-step-02-vi.png',
                actions: [{ type: 'custom', fn: ctx => editFirstNumber(ctx, 1, 1) }],
            },
        ],
    },

    'WEB-011': {
        route: '/website-products',
        role: 'Admin',
        steps: [
            {
                stepIndex: 0,
                file: 'WEB-011-step-01-vi.png',
                actions: [goProducts, blur, { type: 'custom', fn: searchProduct }],
            },
            {
                // Chỉ di chuột vào nút, không mở tab ra domain ngoài.
                stepIndex: 1,
                capture: false,
                actions: [{ type: 'hover', role: 'button', name: /Xem website/ }, { type: 'wait', ms: 1200 }],
            },
        ],
    },

    'WEB-014': {
        route: '/orders',
        role: 'Admin',
        steps: [
            {
                stepIndex: 0,
                file: 'WEB-014-step-01-vi.png',
                actions: [
                    { type: 'goto', path: '/orders' }, blur,
                    { type: 'click', role: 'tab', name: /Đơn hàng lẻ/ },
                    { type: 'wait', ms: 1000 },
                ],
            },
            {
                stepIndex: 1,
                capture: false,
                actions: [{ type: 'click', role: 'tab', name: /Đơn hàng lẻ/ }, { type: 'wait', ms: 1500 }],
            },
        ],
    },
};
