/**
 * Kịch bản Playwright cho các nhóm bài Knowledge Hub: Câu hỏi thường gặp (`faq.ts`),
 * Thiết kế (`design.ts`) và Thuật ngữ (`glossary.ts`).
 * Chỉ chụp trạng thái mặc định của màn hình liên quan, chỉ xem — không bấm lưu/xác nhận,
 * không đổi quyền, không gửi gì ra ngoài. Sidebar làm mờ bằng CSS chỉ cho `.ant-layout-sider`.
 *
 * Bài bỏ qua (xem FAQ-REPORT.md): bài khái niệm/thuật ngữ không gắn thao tác, bài cần tái hiện
 * thông báo lỗi bằng thao tác ghi dữ liệu, /login (mật khẩu), /system/settings (cấm chụp).
 */

async function blurSidebar({ page }) {
    await page.addInitScript(() => {
        const add = () => {
            if (document.getElementById('kh-blur')) return;
            const style = document.createElement('style');
            style.id = 'kh-blur';
            style.textContent = '.ant-layout-sider { filter: blur(7px) !important; }';
            document.head?.appendChild(style);
        };
        document.addEventListener('DOMContentLoaded', add);
        add();
    });
}

const setup = [{ type: 'custom', fn: blurSidebar }];
const settle = { type: 'custom', fn: async ({ page }) => { await page.waitForTimeout(1800); } };

const pageOnly = (id, route, role = 'Admin') => ({
    route, role, setup,
    steps: [{
        stepIndex: 0,
        file: `${id}-step-01-vi.png`,
        actions: [{ type: 'goto', path: route }, settle],
    }],
});

export default {
    'FAQ-002': pageOnly('FAQ-002', '/users'),
    'FAQ-009': pageOnly('FAQ-009', '/sales'),
    'FAQ-012': pageOnly('FAQ-012', '/orders'),
    'FAQ-015': pageOnly('FAQ-015', '/inventory'),
    'FAQ-017': pageOnly('FAQ-017', '/purchasing'),
    'FAQ-024': pageOnly('FAQ-024', '/qc'),
    'FAQ-029': pageOnly('FAQ-029', '/hr'),
    'DES-001': pageOnly('DES-001', '/designs'),
    'GLO-003': pageOnly('GLO-003', '/users/groups'),
    'GLO-004': pageOnly('GLO-004', '/products'),
};
