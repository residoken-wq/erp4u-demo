import { gotoBlur } from '../scenario-helpers.mjs';
import { usersSetup } from './admin.mjs';

const step = (id, stepIndex, actions) => ({
    stepIndex, file: `${id}-step-${String(stepIndex).padStart(2, '0')}-vi.png`, actions,
});
const start = path => ({ stepIndex: 0, capture: false, actions: gotoBlur(path) });
const button = name => ({ type: 'click', role: 'button', name });
const fill = (label, value) => ({ type: 'fill', within: 'dialog', label, exact: true, value });
const confirm = { ...button(/^(OK|Đồng ý|Xác nhận)$/i), within: 'dialog' };
const demoCode = prefix => `${prefix}-${Date.now().toString(36).toUpperCase()}`;

const productSku = demoCode('DEMO-SP');
const customerName = 'Khách hàng Test GS08';

// Một dòng mới, không truyền tồn kho và không dùng lại SKU có sẵn.
async function importProduct({ page }) {
    const { default: ExcelJS } = await import('exceljs');
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Sản phẩm');
    sheet.addRows([['SKU', 'Tên sản phẩm'], [demoCode('DEMO-XL'), 'Sản phẩm Test Excel 01']]);
    await page.getByRole('dialog').locator('input[type=file]').setInputFiles({
        name: 'San-pham-Demo-01.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
    });
}

export default {
    'GS-004': {
        route: '/help', role: 'Kinh Doanh',
        result: 'Trung tâm hướng dẫn hiển thị câu hỏi tìm quy trình.',
        steps: [
            start('/'),
            step('GS-004', 3, [
                ...gotoBlur('/help'),
                { type: 'hover', placeholder: /Tìm kiếm: EasyInvoice/ },
                { type: 'expect', role: 'heading', name: 'Bạn cần trợ giúp quy trình nào hôm nay?' },
            ]),
        ],
    },
    'GS-005': {
        route: '/users', role: 'Admin', setup: usersSetup,
        result: 'Hiển thị vị trí Thêm User và danh sách tài khoản, không mở form mật khẩu.',
        steps: [
            start('/users'),
            step('GS-005', 2, [
                { type: 'wait', role: 'columnheader', name: 'Trạng thái' },
                { type: 'hover', role: 'button', name: /Thêm User/ },
                { type: 'expect', role: 'button', name: /Thêm User/ },
            ]),
        ],
    },
    'GS-006': {
        route: '/categories', role: 'Admin', allowSameOriginWrite: true, resultHoldMs: 1300,
        result: 'Thông báo tạo danh mục thành công và tự động cập nhật giá xuất hiện.',
        steps: [
            start('/categories'),
            step('GS-006', 2, [
                button(/Thêm Danh Mục/),
                fill('Mã Danh Mục', demoCode('DEMO')),
                fill('Tên Danh Mục', 'Danh mục Demo 01'),
                confirm,
                { type: 'expect', text: 'Thành công. Giá sản phẩm sẽ được tự động cập nhật!' },
            ]),
        ],
    },
    'GS-007': {
        route: '/upload', role: 'Admin', allowSameOriginWrite: true,
        result: 'Công cụ nhập sản phẩm báo hoàn tất nhập tệp Excel một dòng.',
        steps: [
            step('GS-007', 2, [
                ...gotoBlur('/upload'),
                { type: 'custom', fn: async ({ page }) => {
                    const card = page.locator('.ant-card').filter({ has: page.getByRole('heading', { name: '2. Sản Phẩm' }) });
                    const open = card.getByRole('button', { name: /Mở Công Cụ Import/ });
                    await open.hover();
                    await open.click();
                } },
                { type: 'hover', within: 'dialog', text: 'Kéo thả file vào đây hoặc click để chọn file' },
                { type: 'custom', fn: importProduct },
                { type: 'expect', within: 'dialog', text: /Import\s+hoàn\s+tất/i },
            ]),
        ],
    },
    'GS-008': {
        route: '/customers', role: 'Kinh Doanh', allowSameOriginWrite: true,
        result: 'Tìm thấy Khách hàng Test GS08 trong danh sách sau khi thêm mới.',
        steps: [
            start('/customers'),
            step('GS-008', 2, [
                button(/Thêm Mới/),
                fill('Tên Khách Hàng', customerName),
                // Mở bằng bàn phím vì lớp hiển thị của Select che input readonly.
                { type: 'press', within: 'dialog', label: /Phân\s*loại/i, key: 'Enter' },
                { type: 'click', text: /^Khách\s+hàng$/i, last: true },
                { type: 'wait', within: 'dialog', text: /^Khách\s+hàng$/i, last: true },
                confirm,
                { type: 'wait', text: 'Thêm mới thành công' },
                { type: 'fill', placeholder: 'Tìm kiếm...', value: customerName },
                { type: 'expect', role: 'row', name: /Khách hàng Test GS08/ },
            ]),
        ],
    },
    'GS-009': {
        route: '/products', role: 'Admin', allowSameOriginWrite: true,
        result: 'Sản phẩm mới được tạo và có thể tiếp tục thiết lập BOM hoặc quy trình.',
        steps: [
            start('/products'),
            step('GS-009', 2, [
                button(/Thêm Mới/),
                fill('Mã Sản Phẩm (SKU)', productSku),
                fill('Tên Sản Phẩm', 'Sản phẩm Test 01'),
                { ...button('Tạo Sản Phẩm & Tiếp tục'), within: 'dialog' },
                { type: 'wait', text: 'Đã tạo sản phẩm mới thành công. Vui lòng thiết lập BOM/Quy trình.' },
                { type: 'expect', within: 'dialog', text: `Cập nhật: ${productSku}` },
            ]),
        ],
    },
    'GS-011': {
        route: '/help', role: 'Admin', maxVideoSeconds: 30,
        result: 'Checklist triển khai hiển thị các bước và trạng thái hoàn thành, không đổi trạng thái.',
        steps: [
            start('/help'),
            step('GS-011', 1, [
                { type: 'click', role: 'tab', name: 'Bắt đầu' },
                { type: 'hover', text: 'Thông tin công ty' },
                { type: 'expect', text: /^(Hoàn thành|Chưa hoàn thành)$/ },
            ]),
        ],
    },
    // Tab Doanh nghiệp & ngân hàng: CHỈ XEM (không bấm Lưu Thông Tin); ô tài khoản/khoá được làm mờ khi quay.
    'GS-003': {
        route: '/system/settings?tab=company', role: 'Admin',
        result: 'Tab Doanh nghiệp & ngân hàng hiển thị hồ sơ pháp nhân và nút Lưu Thông Tin (chỉ xem, không lưu).',
        steps: [
            start('/system/settings?tab=company'),
            step('GS-003', 2, [
                { type: 'wait', text: 'Thông Tin Pháp Nhân Bên Bán' },
                { type: 'hover', text: 'Thông Tin Pháp Nhân Bên Bán' },
                { type: 'hover', role: 'button', name: /Lưu Thông Tin/ },
                { type: 'expect', role: 'button', name: /Lưu Thông Tin/ },
            ]),
        ],
    },
};
