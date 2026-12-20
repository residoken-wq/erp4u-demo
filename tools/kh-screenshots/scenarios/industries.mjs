/**
 * Kịch bản Playwright cho nhóm bài Knowledge Hub Ngành nghề (`industries.ts`, IND-001..IND-007).
 * Playbook theo ngành là bài khái niệm liên phân hệ không có màn hình riêng:
 * chụp 1 ảnh minh họa màn hình bắt đầu quy trình ở bước "Bản đồ quy trình" (stepIndex 4)
 * và quay video ngắn < 30s giới thiệu điểm bắt đầu quy trình.
 * Sidebar (.ant-layout-sider) được làm mờ bằng CSS trước khi chụp.
 */

async function blurSidebar({ page }) {
    await page.addInitScript(() => {
        const add = () => {
            if (document.getElementById('kh-blur')) return;
            const style = document.createElement('style');
            style.id = 'kh-blur';
            style.textContent = '.ant-layout-sider, .ant-layout-sider * { filter: blur(6px) !important; }';
            document.head?.appendChild(style);
        };
        document.addEventListener('DOMContentLoaded', add);
        add();
    });
    await page.evaluate(() => {
        if (document.getElementById('kh-blur')) return;
        const style = document.createElement('style');
        style.id = 'kh-blur';
        style.textContent = '.ant-layout-sider, .ant-layout-sider * { filter: blur(6px) !important; }';
        document.head?.appendChild(style);
    }).catch(() => {});
}

const setup = [{ type: 'custom', fn: blurSidebar }];
const applyBlur = { type: 'custom', fn: blurSidebar };

function industryStart(id, { route, role = 'Admin', tabName, extraActions = [] }) {
    return {
        route,
        role,
        setup,
        steps: [
            {
                stepIndex: 4,
                file: `${id}-step-05-vi.png`,
                actions: [
                    { type: 'goto', path: route },
                    applyBlur,
                    ...(tabName ? [{ type: 'click', role: 'tab', name: tabName, optional: true }] : []),
                    ...extraActions,
                    { type: 'wait', ms: 600 },
                ],
            },
        ],
    };
}

export default {
    'IND-001': industryStart('IND-001', {
        route: '/sales',
        role: 'Kinh Doanh',
        tabName: /Báo Giá/i,
    }),
    'IND-002': industryStart('IND-002', {
        route: '/purchasing',
        role: 'Admin',
        tabName: /Tất cả PO/i,
    }),
    'IND-003': industryStart('IND-003', {
        route: '/planning',
        role: 'Admin',
        tabName: /Lệnh sản xuất/i,
    }),
    'IND-004': industryStart('IND-004', {
        route: '/projects',
        role: 'Admin',
    }),
    'IND-005': industryStart('IND-005', {
        route: '/projects',
        role: 'Admin',
        extraActions: [
            { type: 'click', text: /Dự án Test 01/i, optional: true },
            { type: 'wait', ms: 600 },
        ],
    }),
    'IND-006': industryStart('IND-006', {
        route: '/sales/pos',
        role: 'Kinh Doanh',
    }),
    'IND-007': industryStart('IND-007', {
        route: '/website-products',
        role: 'Admin',
    }),
};
