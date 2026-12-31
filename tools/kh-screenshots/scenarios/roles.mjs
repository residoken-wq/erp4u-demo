// Các bài vai trò chỉ giới thiệu màn hình, không sửa dữ liệu.
import { gotoBlur } from '../scenario-helpers.mjs';
import { usersSetup } from './admin.mjs';

const column = name => ({ role: 'columnheader', name, exact: true });
const tour = (route, role, result, target, tab) => ({
    route, role, result,
    setup: route === '/users' ? usersSetup : [],
    steps: [
        { stepIndex: 0, capture: false, actions: gotoBlur(route) },
        {
            stepIndex: 1, capture: false,
            actions: [
                ...(tab ? [{ type: 'click', role: 'tab', name: tab }] : []),
                { type: 'hover', ...target },
                { type: 'expect', ...target },
            ],
        },
    ],
});

export default {
    'ROLE-001': tour('/', 'Admin', 'Bảng điều hành hiển thị doanh thu tháng này.', { text: 'Doanh thu tháng này' }),
    'ROLE-002': tour('/sales', 'Kinh Doanh', 'Danh sách báo giá hiển thị cột mã báo giá.', column('Mã báo giá'), /Báo Giá/),
    'ROLE-003': tour('/purchasing', 'Admin', 'Danh sách đơn mua hàng hiển thị mã PO.', column('Mã PO'), 'Tất cả PO'),
    'ROLE-004': tour('/inventory', 'Quản Lý Kho', 'Bảng tồn kho toàn hệ thống hiển thị tên hàng.', column('Tên hàng')),
    'ROLE-005': tour('/planning', 'Admin', 'Danh sách đơn cần lập kế hoạch hiển thị ngày giao.', column('Ngày Giao'), 'Danh sách cần lập KHSX'),
    'ROLE-006': tour('/finance', 'Kế Toán', 'Báo cáo hiển thị tổng thu hạch toán.', { text: 'Tổng Thu (Hạch toán)' }, /Báo Cáo & Thống Kê/),
    'ROLE-007': tour('/hr', 'Nhân Sự', 'Màn hình chấm công yêu cầu chọn nhân viên.', { text: 'Chọn nhân viên để chấm công' }, 'Chấm công'),
    'ROLE-008': tour('/projects', 'Admin', 'Trang quản lý dự án hiển thị nút tạo dự án mới.', { role: 'button', name: /Tạo\s+dự\s+án|New\s+Project/i }),
    'ROLE-009': tour('/marketing', 'Admin', 'Bảng chiến dịch hiển thị cột hiệu suất.', column('Hiệu suất'), 'Chiến dịch'),
    'ROLE-010': tour('/users', 'Admin', 'Danh sách người dùng hiển thị trạng thái tài khoản.', column('Trạng thái')),
};
