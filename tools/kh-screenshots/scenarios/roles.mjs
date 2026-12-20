/**
 * Kịch bản video cho nhóm bài "Vai trò" (`roles.ts`). Các bài này không có TODO ảnh
 * (nội dung là bảng quyền/quy trình) nên chỉ quay video mở màn hình chính của vai trò
 * (deepLink của bài). Không lưu dữ liệu. Chỉ có 5 tài khoản demo (Admin, Kinh Doanh,
 * Quản Lý Kho, Kế Toán, Nhân Sự); vai trò khác dùng Admin để xem màn hình.
 */
import { gotoBlur } from '../scenario-helpers.mjs';

const tour = (path, role) => ({
    route: path,
    role,
    steps: [
        { stepIndex: 0, capture: false, actions: gotoBlur(path) },
        {
            stepIndex: 1,
            capture: false,
            settleMs: 1500,
            actions: [{ type: 'custom', fn: async ({ page }) => { await page.mouse.wheel(0, 400); await page.waitForTimeout(800); await page.mouse.wheel(0, -400); } }],
        },
    ],
});

export default {
    'ROLE-001': tour('/', 'Admin'),
    'ROLE-002': tour('/sales', 'Kinh Doanh'),
    'ROLE-003': tour('/purchasing', 'Admin'),
    'ROLE-004': tour('/inventory', 'Quản Lý Kho'),
    'ROLE-005': tour('/planning', 'Admin'),
    'ROLE-006': tour('/finance', 'Kế Toán'),
    'ROLE-007': tour('/hr', 'Nhân Sự'),
    'ROLE-008': tour('/projects', 'Admin'),
    'ROLE-009': tour('/marketing', 'Admin'),
    'ROLE-010': tour('/users', 'Admin'),
};
