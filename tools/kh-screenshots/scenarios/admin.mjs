import { gotoBlur } from '../scenario-helpers.mjs';

// Chỉ xem. Che định danh ngay khi bảng được dựng và cả khi dữ liệu tải lại.
export const usersSetup = [{
    type: 'custom',
    fn: async ({ page }) => page.addInitScript(() => {
        if (location.pathname !== '/users') return;
        const mask = () => {
            const style = document.createElement('style');
            style.textContent = '.ant-layout-sider, .ant-table-tbody > tr > td:nth-child(-n+2) { filter: blur(8px) !important }';
            document.head.appendChild(style);
        };
        if (document.head) mask();
        else document.addEventListener('DOMContentLoaded', mask, { once: true });
    }),
}];

// Tab chỉ hiện khi tenant có gói STUDIO; thiếu thì báo rõ thay vì timeout mơ hồ.
const studioTab = label => ({
    type: 'custom',
    fn: async ({ page }) => {
        const tab = page.getByText(label, { exact: true }).first();
        await tab.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {
            throw new Error('Tenant demo chưa bật gói STUDIO: không có tab “' + label + '” trong Cài đặt hệ thống.');
        });
        await tab.click();
    },
});

const step = (id, index, actions) => ({
    stepIndex: index, file: `${id}-step-0${index + 1}-vi.png`, actions,
});

const pointToReset = [
    { type: 'hover', role: 'button', name: /^lock$/i, within: 'table' },
    { type: 'expect', role: 'tooltip', name: 'Đổi mật khẩu' },
];

// Các tab Cài đặt hệ thống ít nhạy cảm (chủ duyệt 22/12): CHỈ XEM, không bấm Lưu/Tải lên/Khôi phục.
// Tab phải khớp SETTINGS_TAB_ALLOWLIST trong capture.mjs; ô khoá/mật khẩu được làm mờ khi quay.
const viewTab = (id, tab, actions) => [
    { stepIndex: 0, capture: false, actions: gotoBlur(`/system/settings?tab=${tab}`) },
    step(id, 1, actions),
];
export const settingsViewOnly = {
    'ADM-002': {
        route: '/system/settings?tab=print_branding', role: 'Admin',
        result: 'Tab Mẫu in & nhận diện portal hiển thị khu tải banner, con dấu và nút Lưu Màu Sắc & Chân Trang (chỉ xem, không lưu).',
        steps: viewTab('ADM-002', 'print_branding', [
            { type: 'wait', text: /1\. Header Banner Mẫu In/ },
            { type: 'hover', role: 'button', name: /Tải Banner Mới Lên/ },
            { type: 'hover', role: 'button', name: /Tải Con Dấu Lên/ },
            { type: 'hover', role: 'button', name: /Lưu Màu Sắc & Chân Trang/ },
            { type: 'expect', role: 'button', name: /Lưu Màu Sắc & Chân Trang/ },
        ]),
    },
    'ADM-003': {
        route: '/system/settings?tab=contracts', role: 'Admin',
        result: 'Tab Mẫu hợp đồng hiển thị danh sách mẫu hợp đồng và nút Tạo Mẫu Mới (chỉ xem, không tạo).',
        steps: viewTab('ADM-003', 'contracts', [
            { type: 'wait', role: 'heading', name: 'Danh Sách Mẫu Hợp Đồng Kinh Tế' },
            { type: 'hover', role: 'button', name: /Tạo Mẫu Mới/ },
            { type: 'expect', role: 'columnheader', name: 'Tên Mẫu Hợp Đồng' },
        ]),
    },
    'ADM-026': {
        route: '/system/settings?tab=delivery_notice', role: 'Admin',
        result: 'Tab Mẫu thông báo giao hàng hiển thị danh sách mẫu và nút Khôi phục 4 mẫu chuẩn (chỉ xem, không khôi phục).',
        steps: viewTab('ADM-026', 'delivery_notice', [
            { type: 'wait', role: 'heading', name: /Mẫu Thông Báo Giao Hàng/ },
            { type: 'hover', role: 'button', name: /Khôi phục 4 mẫu chuẩn/ },
            { type: 'expect', role: 'button', name: /Khôi phục 4 mẫu chuẩn/ },
        ]),
    },
    'ADM-027': {
        route: '/system/settings?tab=cost_formula', role: 'Admin',
        result: 'Tab Công thức giá vốn hiển thị danh sách công thức theo ngữ cảnh và nhóm hàng (chỉ xem, không kích hoạt).',
        steps: viewTab('ADM-027', 'cost_formula', [
            { type: 'wait', text: /Công thức tính giá vốn/ },
            { type: 'hover', text: 'Danh sách công thức theo ngữ cảnh & nhóm hàng' },
            { type: 'expect', text: 'Danh sách công thức theo ngữ cảnh & nhóm hàng' },
        ]),
    },
    // Quay bằng KH_SHOT_LOGIN=demo-button KH_SHOT_ARTICLES=ADM-029. Có ghi (PATCH mẫu mặc định) nhưng trả lại mẫu cũ ngay trong kịch bản.
    // Bước /sales (hộp “In Báo giá”, ảnh step-01) không nằm trong kịch bản này vì video chỉ quay một vai trò (Admin).
    'ADM-029': {
        route: '/system/settings?tab=print_branding', role: 'Admin', allowSameOriginWrite: true, resultHoldMs: 2500,
        result: 'Thẻ Báo giá trong “Mẫu in mặc định theo chứng từ” đổi sang mẫu A5, hiện khung xem trước, rồi được trả về mẫu cũ.',
        steps: [{
            stepIndex: 2, file: 'ADM-029-step-03-vi.png',
            actions: [
                ...gotoBlur('/system/settings?tab=print_branding'),
                // Trang chưa đọc ?tab= khi tải: phải bấm tab.
                { type: 'click', text: /^Mẫu in & nhận diện portal$/i },
                { type: 'wait', text: 'Mẫu in mặc định theo chứng từ', exact: true },
                { type: 'scroll', text: 'Mẫu in mặc định theo chứng từ', exact: true },
                {
                    type: 'custom',
                    fn: async ({ page, ctx }) => {
                        const combo = page.getByRole('combobox', { name: 'Mẫu mặc định Báo giá' });
                        const frame = page.locator('iframe[title="Xem trước Báo giá"]');
                        const card = combo.locator('xpath=ancestor::div[contains(@class,"ant-card")][1]');
                        const shown = () => card.locator('.ant-select-selection-item').first().innerText();
                        await frame.waitFor({ state: 'visible' });
                        const current = (await shown()).trim();
                        const pick = async (name, hold) => {
                            const box = await combo.boundingBox();
                            if (ctx.recordVideo) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 15 });
                            await combo.click({ force: true });
                            const dd = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last();
                            const opt = dd.locator('.ant-select-item-option').filter({ hasText: name }).first();
                            await opt.waitFor({ state: 'visible' });
                            if (ctx.recordVideo) {
                                const ob = await opt.boundingBox();
                                await page.mouse.move(ob.x + ob.width / 2, ob.y + ob.height / 2, { steps: 12 });
                            }
                            await opt.click();
                            await page.getByText('Đã lưu mẫu mặc định').first().waitFor({ state: 'visible' });
                            await frame.waitFor({ state: 'visible' });
                            await page.waitForTimeout(hold);
                        };
                        await pick('A5', 2500);
                        if (!/A5/.test(await shown())) throw new Error('Chưa chọn được mẫu A5');
                        await page.locator('.ant-message-notice').first().waitFor({ state: 'hidden', timeout: 8000 }).catch(() => {});
                        await pick(current, 1500);
                    },
                },
                { type: 'expect', role: 'combobox', name: 'Mẫu mặc định Báo giá' },
            ],
        }],
    },
    // CẦN gói STUDIO trên demo. Nhân bản mẫu hệ thống, kéo khối “Văn bản” vào cột, gõ {{ rồi xem trước; KHÔNG bấm Lưu mẫu.
    'ADM-030': {
        route: '/system/settings?tab=print_studio', role: 'Admin', resultHoldMs: 2500,
        result: 'Hộp “Xem trước · Báo giá” hiện mẫu vừa thiết kế với khối văn bản chứa biến; mẫu chưa được lưu.',
        steps: [{
            stepIndex: 1, file: 'ADM-030-step-02-vi.png',
            actions: [
                ...gotoBlur('/system/settings?tab=print_studio'),
                studioTab('Thiết kế mẫu in'),
                { type: 'wait', role: 'button', name: 'Nhân bản để sửa' },
                { type: 'click', role: 'button', name: 'Nhân bản để sửa', nth: 0 },
                { type: 'wait', role: 'button', name: 'Lưu mẫu' },
                {
                    type: 'custom',
                    fn: async ({ page, ctx }) => {
                        const move = async (box, steps = 20) => ctx.recordVideo
                            && page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps });
                        const item = page.locator('aside button', { hasText: 'Văn bản' }).first();
                        await item.waitFor({ state: 'visible' });
                        const target = page.locator('.ps-col').last();
                        await target.scrollIntoViewIfNeeded();
                        const from = await item.boundingBox();
                        const to = await target.boundingBox();
                        const fx = from.x + from.width / 2, fy = from.y + from.height / 2;
                        await page.mouse.move(fx, fy, { steps: ctx.recordVideo ? 15 : 2 });
                        await page.mouse.down();
                        await page.mouse.move(fx + 12, fy + 12, { steps: 4 });
                        await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 30 });
                        await page.waitForTimeout(400);
                        await page.mouse.up();
                        const area = page.getByPlaceholder('Gõ {{ hoặc / để chèn biến');
                        await area.waitFor({ state: 'visible', timeout: 10000 });
                        await move(await area.boundingBox());
                        await area.click();
                        await area.pressSequentially('Khách: {{', { delay: 90 });
                        const list = page.locator('.ps-variables button');
                        await list.first().waitFor({ state: 'visible' });
                        await page.waitForTimeout(1800);
                        const named = list.filter({ hasText: /khách/i }).first();
                        await ((await named.count()) ? named : list.first()).click();
                        await page.waitForTimeout(800);
                        const preview = page.getByRole('button', { name: 'Xem trước' });
                        await move(await preview.boundingBox());
                        await preview.click();
                    },
                },
                { type: 'wait', text: /^Xem trước · / },
                { type: 'wait', ms: 1500 },
                { type: 'expect', text: /^Xem trước · / },
            ],
        }],
    },
    // CẦN gói STUDIO trên demo. Chọn vai trò, kéo đổi chỗ 1 widget, bật xem trước theo quyền; KHÔNG bấm Lưu.
    'ADM-031': {
        route: '/system/settings?tab=dashboard_layout', role: 'Admin', resultHoldMs: 2500,
        result: 'Bố cục dashboard của vai trò đã chọn hiện widget đổi vị trí ở chế độ xem trước theo quyền; chưa lưu.',
        steps: [{
            stepIndex: 1, file: 'ADM-031-step-02-vi.png',
            actions: [
                ...gotoBlur('/system/settings?tab=dashboard_layout'),
                studioTab('Bố cục dashboard'),
                { type: 'wait', text: 'Bố cục dashboard theo vai trò', exact: true },
                {
                    // Select vai trò không có aria-label: bấm theo placeholder rồi chọn option.
                    type: 'custom',
                    fn: async ({ page }) => {
                        await page.locator('.ant-select').filter({ hasText: 'Chọn vai trò' }).first().click();
                        await page.locator('.ant-select-item-option').filter({ hasText: /Kinh doanh/i }).first().click();
                    },
                },
                { type: 'wait', role: 'button', name: /Khôi phục mặc định/ },
                {
                    type: 'custom',
                    fn: async ({ page, ctx }) => {
                        const items = page.locator('.react-grid-item');
                        await items.first().waitFor({ state: 'visible', timeout: 15000 });
                        const n = await items.count();
                        const a = await items.first().boundingBox();
                        const d = await items.nth(Math.min(n - 1, 1)).boundingBox();
                        const sx = a.x + 30, sy = a.y + 14;
                        await page.mouse.move(sx, sy, { steps: ctx.recordVideo ? 15 : 2 });
                        await page.mouse.down();
                        await page.mouse.move(sx + 8, sy + 8, { steps: 4 });
                        await page.mouse.move(d.x + 30, d.y + d.height + 40, { steps: 30 });
                        await page.waitForTimeout(500);
                        await page.mouse.up();
                        await page.waitForTimeout(800);
                        const sw = page.getByRole('switch');
                        const sb = await sw.boundingBox();
                        if (ctx.recordVideo) await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2, { steps: 15 });
                        await sw.click();
                    },
                },
                { type: 'wait', ms: 1500 },
                { type: 'expect', text: 'Xem trước theo quyền của vai trò', exact: true },
            ],
        }],
    },
};

export default {
    ...settingsViewOnly,
    'ADM-012': {
        route: '/finance', role: 'Admin',
        result: 'Báo cáo thu chi hiển thị tổng thu và tổng chi hạch toán.',
        steps: [
            step('ADM-012', 0, [
                ...gotoBlur('/finance?tab=REPORT'),
                { type: 'wait', text: 'Tổng Thu (Hạch toán)' },
            ]),
            step('ADM-012', 1, [
                { type: 'click', role: 'button', name: /Tải dữ liệu/ },
                { type: 'expect', text: 'Tổng Chi (Hạch toán)' },
            ]),
        ],
    },
    'ADM-014': {
        route: '/users', role: 'Admin', setup: usersSetup,
        result: 'Chú thích “Đổi mật khẩu” hiện cạnh biểu tượng khóa, không mở biểu mẫu.',
        steps: [
            step('ADM-014', 0, gotoBlur('/users')),
            step('ADM-014', 1, pointToReset),
        ],
    },
    'ADM-019': {
        route: '/orders', role: 'Admin',
        result: 'Chân bảng đơn hàng hiển thị tổng số đơn trong danh sách.',
        steps: [
            step('ADM-019', 0, [
                ...gotoBlur('/orders'),
                { type: 'hover', text: /^Tổng \d+ đơn hàng$/ },
                { type: 'expect', text: /^Tổng \d+ đơn hàng$/ },
            ]),
        ],
    },
    // Quay bằng KH_SHOT_LOGIN=demo-button KH_SHOT_ARTICLES=ADM-032.
    // Công tắc tự lưu qua POST /api/system/config (key ONLINE_ORDER_REQUIRE_STOCK) và trả lại trạng thái ban đầu ngay trong kịch bản.
    'ADM-032': {
        route: '/system/settings?tab=operations',
        role: 'Admin',
        allowSameOriginWrite: true,
        allowedConfigKeys: ['ONLINE_ORDER_REQUIRE_STOCK'],
        resultHoldMs: 2500,
        // Trả công tắc về trạng thái trước khi quay bằng API sau màn kết, để video không hiện bước tắt lại.
        teardown: async ({ page, ctx }) => {
            const initial = ctx.shared.adm032Initial;
            if (typeof initial !== 'boolean') return;
            const status = await page.evaluate(async value => {
                const res = await fetch('/api/system/config', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` },
                    body: JSON.stringify({ key: 'ONLINE_ORDER_REQUIRE_STOCK', value: String(value) }),
                });
                return res.status;
            }, initial);
            if (status < 200 || status >= 300) throw new Error(`Không trả được ONLINE_ORDER_REQUIRE_STOCK về ${initial}: HTTP ${status}`);
        },
        result: 'Công tắc “Kiểm tồn khi khách đặt đơn online” chuyển sang Bật kèm mô tả giữ chỗ tạm 5 ngày và thông báo “Đã lưu”, rồi được trả về trạng thái ban đầu.',
        steps: [{
            stepIndex: 0,
            file: 'ADM-032-step-01-vi.webp',
            actions: [
                ...gotoBlur('/system/settings?tab=operations'),
                { type: 'wait', text: 'Cấu Hình Chính Sách Kho', exact: true },
                { type: 'wait', text: 'Kiểm tồn khi khách đặt đơn online', exact: true },
                { type: 'scroll', text: 'Kiểm tồn khi khách đặt đơn online', exact: true },
                {
                    type: 'custom',
                    fn: async ({ page, ctx }) => {
                        const item = page.locator('.ant-form-item').filter({ hasText: 'Kiểm tồn khi khách đặt đơn online' }).first();
                        const label = item.getByText('Kiểm tồn khi khách đặt đơn online', { exact: true }).first();
                        const sw = item.getByRole('switch');
                        await sw.waitFor({ state: 'visible', timeout: 15000 });
                        await item.scrollIntoViewIfNeeded();
                        await page.waitForTimeout(500);

                        const moveTo = async loc => {
                            if (!ctx.recordVideo) return;
                            const box = await loc.boundingBox();
                            if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 15 });
                        };

                        await moveTo(label);
                        const initialChecked = (await sw.getAttribute('aria-checked')) === 'true';
                        let currentChecked = initialChecked;

                        const toggleTo = async targetChecked => {
                            if (currentChecked === targetChecked) return;
                            await moveTo(sw);
                            const [res] = await Promise.all([
                                page.waitForResponse(
                                    r => new URL(r.url()).pathname === '/api/system/config' && r.request().method() === 'POST',
                                    { timeout: 15000 },
                                ),
                                sw.click(),
                            ]);
                            if (!res.ok()) {
                                throw new Error(`POST /api/system/config lỗi HTTP ${res.status()}`);
                            }
                            await page.getByText('Đã lưu', { exact: true }).first().waitFor({ state: 'visible', timeout: 10000 });
                            currentChecked = (await sw.getAttribute('aria-checked')) === 'true';
                            if (currentChecked !== targetChecked) {
                                throw new Error(`Công tắc chưa chuyển sang ${targetChecked ? 'Bật' : 'Tắt'}`);
                            }
                        };

                        const holdReservationNote = async () => {
                            const note = item.getByText(/giữ chỗ tạm 5 ngày/);
                            await note.waitFor({ state: 'visible', timeout: 5000 });
                            await moveTo(note);
                            await page.waitForTimeout(2200);
                        };

                        ctx.shared.adm032Initial = initialChecked;
                        if (initialChecked) {
                            await toggleTo(false);
                            await page.locator('.ant-message-notice').first().waitFor({ state: 'hidden', timeout: 8000 }).catch(() => {});
                        }
                        await toggleTo(true);
                        await holdReservationNote();
                    },
                },
                { type: 'expect', text: /giữ chỗ tạm 5 ngày/ },
            ],
        }],
    },
};
