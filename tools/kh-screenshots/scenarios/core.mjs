/**
 * Kịch bản Playwright cho nhóm bài Knowledge Hub Lõi (`core.ts`).
 * Ưu tiên getByRole / getByText, chỉ dùng dữ liệu giả. Không lưu/gửi dữ liệu, không chạm /system/settings.
 * Ảnh chụp trạng thái danh sách (khớp TODO bước 1); các bước sau chỉ mở biểu mẫu để quay video rồi đóng, không bấm Lưu.
 */

/** Làm mờ riêng thanh bên (không dùng [class*=sider] vì trúng cả layout). */
async function blurSidebar({ page }) {
    await page.addStyleTag({ content: '.ant-layout-sider { filter: blur(7px) !important; }' });
}

/** Mở biểu mẫu bằng nút khớp mẫu (nếu có) để video có thao tác, sau đó đóng bằng Escape. */
async function peekForm({ page, settle }, pattern) {
    const btn = page.getByRole('button', { name: pattern }).first();
    if (await btn.isVisible().catch(() => false)) {
        await btn.click().catch(() => {});
        await page.waitForTimeout(1200);
        await settle();
        await page.keyboard.press('Escape').catch(() => {});
        await page.waitForTimeout(500);
    }
}

function listPage(id, route, { open, ext = 'png' } = {}) {
    const steps = [
        {
            stepIndex: 0,
            file: `${id}-step-01-vi.${ext}`,
            actions: [
                { type: 'goto', path: route },
                { type: 'custom', fn: blurSidebar },
                { type: 'wait', ms: 800 },
            ],
        },
    ];
    if (open) {
        steps.push({
            stepIndex: 1,
            capture: false,
            actions: [{ type: 'custom', fn: ctx => peekForm(ctx, open) }, { type: 'wait', ms: 800 }],
        });
    } else {
        steps.push({
            stepIndex: 1,
            capture: false,
            actions: [{ type: 'scroll', direction: 'down' }, { type: 'wait', ms: 1200 }],
        });
    }
    return { route, role: 'Admin', steps };
}

const ADD = /Thêm|Tạo/i;

export default {
    'COR-001': {
        route: '/login',
        requiresLogin: false,
        steps: [
            {
                stepIndex: 0,
                file: 'COR-001-step-01-vi.png',
                actions: [{ type: 'goto', path: '/login' }, { type: 'wait', ms: 1500 }],
            },
        ],
    },
    // COR-002: chỉ có API, không có TODO ảnh -> chỉ quay video trang đăng nhập (không gửi yêu cầu đặt lại).
    'COR-002': {
        route: '/login',
        requiresLogin: false,
        steps: [
            {
                stepIndex: 0,
                capture: false,
                actions: [
                    { type: 'goto', path: '/login' },
                    { type: 'wait', ms: 1500 },
                    { type: 'hover', text: /Quên mật khẩu/i, optional: true },
                    { type: 'wait', ms: 1200 },
                ],
            },
        ],
    },
    'COR-003': listPage('COR-003', '/profile'),
    'COR-004': listPage('COR-004', '/users', { open: ADD }),
    'COR-005': listPage('COR-005', '/users/groups', { open: ADD }),
    'COR-007': listPage('COR-007', '/system/rbac'),
    'COR-008': listPage('COR-008', '/system/logs'),
    'COR-010': listPage('COR-010', '/sales', { open: ADD }),
    'COR-011': listPage('COR-011', '/customers'),
    'COR-012': listPage('COR-012', '/customers'),
    'COR-014': listPage('COR-014', '/orders'),
    'COR-015': listPage('COR-015', '/suppliers', { open: ADD }),
    'COR-016': listPage('COR-016', '/suppliers'),
    'COR-017': listPage('COR-017', '/products', { open: ADD }),
    'COR-018': listPage('COR-018', '/products'),
    'COR-019': listPage('COR-019', '/combos', { open: ADD }),
    'COR-020': listPage('COR-020', '/categories', { open: ADD }),
    'COR-021': listPage('COR-021', '/manufacturers', { open: ADD }),
    'COR-022': listPage('COR-022', '/packing-specs', { open: ADD }),
    'COR-023': listPage('COR-023', '/products'),
    'COR-024': listPage('COR-024', '/upload'),
    'COR-025': listPage('COR-025', '/upload'),
    'COR-026': listPage('COR-026', '/upload'),
    'COR-027': listPage('COR-027', '/workspace', { open: ADD }),
    'COR-028': listPage('COR-028', '/workspace?tab=discussions', { open: ADD }),
    'COR-029': listPage('COR-029', '/announcements', { open: ADD }),
    'COR-030': listPage('COR-030', '/'),
    // COR-031: bỏ qua — route /workspace/discussions/:id có tham số; trang chi tiết treo khi chụp (screenshot timeout) trên tenant demo.
};
