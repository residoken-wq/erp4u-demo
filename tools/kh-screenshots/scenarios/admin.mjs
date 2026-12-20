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

export default {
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
