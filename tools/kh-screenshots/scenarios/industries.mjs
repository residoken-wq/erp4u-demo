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

function industryStart(id, { route, role = 'Admin', tabName, extraActions = [], result, expect, write = false }) {
    return {
        route,
        role,
        setup,
        result,
        allowSameOriginWrite: write,
        steps: [
            {
                stepIndex: 4,
                file: `${id}-step-05-vi.png`,
                actions: [
                    { type: 'goto', path: route },
                    applyBlur,
                    ...(tabName ? [{ type: 'click', role: 'tab', name: tabName }] : []),
                    ...extraActions,
                    { type: 'expect', ...expect },
                ],
            },
        ],
    };
}

const search = placeholder => ({ type: 'fill', placeholder, value: 'DEMO-S' });
const demoRow = { role: 'row', name: /DEMO-S\d+/i };
const course = 'Khai giảng Demo ' + String(Date.now()).slice(-6);

export default {
    'IND-001': industryStart('IND-001', {
        route: '/sales',
        role: 'Kinh Doanh',
        tabName: /Báo Giá/i,
        result: 'Bảng báo giá hiển thị mã báo giá mẫu.',
        expect: { role: 'row', name: /#BG-\d+-\d+/i },
    }),
    'IND-002': industryStart('IND-002', {
        route: '/purchasing',
        role: 'Admin',
        tabName: /Tất cả PO/i,
        extraActions: [search('Tìm PO...'), { type: 'click', text: /^DEMO-S\d+.*PO/i }],
        result: 'Xem số dư của đơn mua mẫu.',
        expect: { within: 'dialog', text: 'Còn lại', exact: true },
    }),
    'IND-003': industryStart('IND-003', {
        route: '/planning',
        role: 'Admin',
        tabName: /Lệnh sản xuất/i,
        extraActions: [search(/Tìm mã lệnh, SKU/)],
        result: 'Lọc lệnh sản xuất theo mã lệnh hoặc SKU mẫu.',
        expect: demoRow,
    }),
    'IND-004': industryStart('IND-004', {
        route: '/projects',
        role: 'Admin',
        write: true,
        extraActions: [
            { type: 'click', role: 'heading', name: /^(DEMO-S\d+|Dự án (Test|Demo)\b)/i },
            { type: 'click', role: 'tab', name: /^Mốc \(/ },
            { type: 'click', role: 'button', name: /Thêm mốc/ },
            { type: 'fill', within: 'dialog', label: 'Tên mốc', value: course },
            { type: 'click', within: 'dialog', role: 'button', name: 'Lưu' },
        ],
        result: 'Mốc khai giảng vừa lưu xuất hiện trong bảng mốc.',
        expect: { role: 'row', name: new RegExp(course) },
    }),
    'IND-005': industryStart('IND-005', {
        route: '/projects',
        role: 'Admin',
        extraActions: [
            { type: 'click', role: 'heading', name: /^(DEMO-S\d+|Dự án (Test|Demo)\b)/i },
            { type: 'click', role: 'tab', name: 'Phân tích chi phí' },
        ],
        result: 'Đối chiếu chi phí thực tế và dự toán dự án.',
        expect: { text: 'Tổng chi phí (THỰC / DỰ TOÁN)' },
    }),
    'IND-006': industryStart('IND-006', {
        route: '/sales/pos',
        role: 'Kinh Doanh',
        extraActions: [
            // Chọn sản phẩm có giá bán (SP Test 05) để giỏ hàng không hiện 0đ.
            { type: 'fill', placeholder: /Tìm sản phẩm \(Tên, SKU/, value: 'Sản phẩm Test 05' },
            { type: 'click', role: 'button', name: /^(plus )?Thêm$/i },
        ],
        result: 'Giỏ hàng có sản phẩm mẫu để kiểm tra trước thanh toán.',
        expect: { role: 'button', name: 'minus', exact: true },
    }),
    'IND-007': industryStart('IND-007', {
        route: '/website-products',
        role: 'Admin',
        extraActions: [search('Tìm kiếm...')],
        result: 'Đối chiếu SKU mẫu và cờ hiển thị trên website.',
        expect: demoRow,
    }),
};
