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
    // Chỉ đọc, dữ liệu sẵn có trên demo: quay bằng KH_SHOT_LOGIN=demo-button KH_SHOT_ARTICLES=ADM-029.
    // Mở báo giá, mở hộp “In Báo giá” và dừng ở khung xem trước; không bấm In.
    'ADM-029': {
        route: '/sales', role: 'Kinh Doanh',
        result: 'Hộp “In Báo giá” hiển thị ô Mẫu in, ô Khổ giấy và khung xem trước bản in (không in).',
        steps: [
            step('ADM-029', 0, [
                ...gotoBlur('/sales'),
                { type: 'click', role: 'tab', name: /Báo Giá/i },
                {
                    type: 'custom',
                    fn: async ({ page }) => {
                        const row = page.getByRole('row').filter({ has: page.getByRole('button') }).nth(1);
                        await row.waitFor({ state: 'visible' });
                        // Thao tác cột Báo giá: Copy(0), Link(1), Xem(2), Sửa(3)
                        await row.getByRole('button').nth(3).click();
                        const dialog = page.getByRole('dialog').last();
                        await dialog.waitFor({ state: 'visible' });
                        await dialog.getByRole('button', { name: /In Báo giá/ }).click();
                    },
                },
                { type: 'wait', text: /^In · Báo giá$/ },
            ]),
            step('ADM-029', 1, [
                { type: 'hover', within: 'dialog', label: 'Mẫu in' },
                { type: 'expect', within: 'dialog', text: 'Mẫu in' },
            ]),
        ],
    },
    // ADM-030 (Thiết kế mẫu in) và ADM-031 (Bố cục dashboard): CẦN gói STUDIO trên demo — chưa có kịch bản.
    // Khi demo bật STUDIO, thêm kịch bản chỉ xem cho tab print_studio / dashboard_layout (không Lưu, không Đặt mặc định,
    // không Khôi phục) và thêm tab vào SETTINGS_TAB_ALLOWLIST trong capture.mjs.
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
};
