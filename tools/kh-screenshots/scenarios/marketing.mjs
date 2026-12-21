// Chỉ lưu bản nháp, không chọn lịch gửi, không kích hoạt chiến dịch hoặc đồng bộ đơn.
import { blurSidebarSetup } from '../scenario-helpers.mjs';

const admin = { role: 'Admin', setup: [blurSidebarSetup] };
const step = (id, i, actions, file) => ({
    stepIndex: i,
    file: file ?? `${id}-step-${String(i + 1).padStart(2, '0')}-vi.png`,
    actions,
});

export default {
    'MKT-001': {
        route: '/marketing', ...admin, allowSameOriginWrite: true,
        result: 'Chiến dịch Test 01 xuất hiện trong danh sách với trạng thái DRAFT.',
        steps: [
            step('MKT-001', 0, [
                { type: 'goto', path: '/marketing' },
                { type: 'click', role: 'button', name: /Tạo Chiến dịch/ },
                { type: 'wait', role: 'dialog' },
            ]),
            step('MKT-001', 1, [
                { type: 'fill', within: 'dialog', label: 'Tên chiến dịch', value: 'Chiến dịch Test 01' },
                { type: 'select', within: 'dialog', role: 'combobox', name: /Loại/, option: 'Email Marketing' },
            ]),
            step('MKT-001', 2, [
                { type: 'click', within: 'dialog', role: 'button', name: 'Lưu', exact: true },
                { type: 'wait', text: 'Tạo chiến dịch thành công', exact: true },
                { type: 'expect', role: 'row', name: /Chiến dịch Test 01.*DRAFT/ },
            ]),
        ],
    },
    'MKT-003': {
        route: '/marketing', ...admin,
        result: 'Bảng phân khúc hiển thị các cột tên và số khách hàng.',
        steps: [
            step('MKT-003', 0, [
                { type: 'goto', path: '/marketing' },
                { type: 'click', role: 'tab', name: /Phân khúc/ },
                { type: 'wait', role: 'columnheader', name: 'Tên phân khúc' },
            ]),
            { stepIndex: 1, capture: false, actions: [
                { type: 'expect', role: 'columnheader', name: 'Số khách hàng' },
            ] },
        ],
    },
    'MKT-019': {
        route: '/social/channels', ...admin,
        result: 'Hiện số kênh hoạt động và cột Đồng bộ lần cuối của danh sách kênh.',
        steps: [
            step('MKT-019', 0, [
                { type: 'goto', path: '/social/channels' },
                { type: 'wait', text: 'Kênh hoạt động' },
            ], 'MKT-019-step-01-vi.webp'),
            { stepIndex: 1, capture: false, actions: [
                { type: 'hover', role: 'columnheader', name: 'Trạng thái' },
                { type: 'expect', role: 'columnheader', name: 'Đồng bộ lần cuối' },
            ] },
        ],
    },
    'MKT-020': {
        route: '/social/orders', ...admin,
        result: 'Màn hình Đơn hàng từ Social hiện bộ lọc Nền tảng, Trạng thái và bảng đơn (demo chưa có đơn nên bảng trống).',
        steps: [
            step('MKT-020', 0, [
                { type: 'goto', path: '/social/orders' },
                { type: 'wait', role: 'columnheader', name: 'Mã đơn' },
            ], 'MKT-020-step-01-vi.webp'),
            { stepIndex: 1, capture: false, actions: [
                { type: 'hover', role: 'columnheader', name: 'Nền tảng' },
                { type: 'expect', role: 'columnheader', name: 'Đồng bộ' },
            ] },
        ],
    },
};
