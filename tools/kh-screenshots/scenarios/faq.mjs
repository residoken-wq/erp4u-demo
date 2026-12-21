import { blurSidebar, gotoBlur } from '../scenario-helpers.mjs';
import { executeAction } from '../scenarios.mjs';

const tab = name => ({ type: 'click', role: 'tab', name });
const column = name => ({ role: 'columnheader', name, exact: true });
const view = (id, route, result, target, ...actions) => ({
    route, role: 'Admin', result,
    steps: [{
        stepIndex: 0,
        file: `${id}-step-01-vi.png`,
        actions: [
            ...gotoBlur(route), ...actions,
            { type: 'hover', ...target },
            { type: 'expect', ...target },
        ],
    }],
});

// Ô liên kết cần ID số. Chỉ dùng phản hồi của danh sách đơn trên giao diện.
async function findDemoOrder({ page, ctx }) {
    const [response] = await Promise.all([
        page.waitForResponse(res => {
            const url = new URL(res.url());
            return url.origin === new URL(ctx.base).origin && url.pathname.endsWith('/sales')
                && res.request().method() === 'GET' && ['xhr', 'fetch'].includes(res.request().resourceType()) && res.ok();
        }, { timeout: ctx.timeout }),
        executeAction(page, { type: 'goto', path: '/orders' }, ctx),
    ]);
    await blurSidebar({ page });
    const orders = await response.json();
    const demo = orders.find(order => /^DEMO-S\d+-SO/i.test(order.order_code) && Number.isSafeInteger(order.id));
    if (!demo) throw new Error('Không tìm thấy đơn bán DEMO-S để liên kết thiết kế.');
    ctx.shared.orderId = demo.id;
}

const fill = (label, value) => ({ type: 'fill', within: 'dialog', label, value });

export default {
    'FAQ-002': view('FAQ-002', '/help/FAQ-002', 'Hướng dẫn nêu độ dài tối thiểu của mật khẩu mới.',
        { text: /^Chọn mật khẩu mới có ít nhất 8 ký tự/ }),
    'FAQ-009': view('FAQ-009', '/sales', 'Bảng báo giá hiển thị cột thao tác để kiểm tra khả năng chốt đơn.',
        column('Thao tác'), tab(/Báo Giá/)),
    'FAQ-012': view('FAQ-012', '/orders', 'Danh sách lọc theo đơn đã giao hiển thị cột trạng thái.',
        column('Trạng Thái'), tab('Đã Giao')),
    'FAQ-015': view('FAQ-015', '/inventory?tab=RECEIPTS', 'Bảng nhập chờ duyệt hiển thị mã phiếu để đối chiếu.',
        column('Mã Phiếu')),
    'FAQ-017': view('FAQ-017', '/help/FAQ-017', 'Hướng dẫn nêu cách bổ sung mặt hàng vào nháp PO.',
        { text: /^Trong nháp PO, thêm mặt hàng/ }),
    'FAQ-024': view('FAQ-024', '/qc', 'Danh sách phiếu QC hiển thị tỷ lệ lỗi.',
        column('% Lỗi'), tab('Danh sách Phiếu QC')),
    'FAQ-029': view('FAQ-029', '/hr', 'Danh sách chấm công của nhân viên demo hiển thị cột Check-in.',
        column('Check-in'), tab('Chấm công'),
        { type: 'click', within: { role: 'tabpanel', name: /Chấm công/ }, text: /Nhân viên Test 01|Nhân viên Demo|DEMO-S\d+/i },
        { type: 'click', role: 'img', name: 'unordered-list' }),
    'DES-001': {
        route: '/designs', role: 'Admin', allowSameOriginWrite: true,
        result: 'Danh sách hiển thị đơn thiết kế cho Khách hàng Test DES01 sau khi lưu với ID đơn bán demo.',
        steps: [{
            stepIndex: 0, file: 'DES-001-step-01-vi.png',
            actions: [
                { type: 'custom', fn: findDemoOrder },
                ...gotoBlur('/designs'),
                tab('Đơn Thiết Kế'),
                { type: 'click', role: 'button', name: /Tạo Đơn Thiết Kế/ },
                fill('Tên đơn vị (Tiếng Việt/Anh)', 'Khách hàng Test DES01'),
                { type: 'custom', fn: ({ page, ctx }) => executeAction(page,
                    fill('Liên kết Đơn hàng (SO / PO)', String(ctx.shared.orderId)), ctx) },
                { type: 'select', within: 'dialog', label: 'Loại sản phẩm', option: /^Túi$/ },
                fill('Kích thước', '50x41 cm'),
                fill('Số lượng đặt', '100'),
                { type: 'click', within: 'dialog', role: 'button', name: 'Lưu Đơn Thiết Kế' },
                { type: 'wait', text: 'Tạo đơn thiết kế thành công' },
                { type: 'fill', placeholder: 'Tìm theo mã, tên đơn vị...', value: 'Khách hàng Test DES01' },
                { type: 'expect', role: 'row', name: /Khách hàng Test DES01/ },
            ],
        }],
    },
    'GLO-003': view('GLO-003', '/users/groups', 'Danh sách nhóm hiển thị cột quyền hạn.', column('Quyền hạn')),
    'GLO-004': view('GLO-004', '/products', 'Danh mục sản phẩm hiển thị mã SKU.', column('Mã (SKU)')),
};
