/**
 * Hàm dùng chung cho các kịch bản nhóm Bắt đầu / Vai trò.
 * (Đặt ngoài thư mục scenarios/ vì capture nạp mọi .mjs trong đó như một map kịch bản.)
 */

/** Làm mờ thanh bên (sidebar) để không lộ cấu hình menu riêng của tenant. */
export async function blurSidebar({ page }) {
    await page.addStyleTag({ content: '.ant-layout-sider { filter: blur(6px) !important; }' });
}

/** Điều hướng rồi làm mờ sidebar (style tag mất sau mỗi lần tải lại trang). */
export const gotoBlur = path => [
    { type: 'goto', path },
    { type: 'custom', fn: blurSidebar },
];
