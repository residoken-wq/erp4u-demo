// Các bài chỉ có API dừng ở bước đối chiếu cuối của hướng dẫn, không xuất bản.
const goProducts = { type: 'goto', path: '/website-products' };
const blur = { type: 'custom', fn: async ({ page }) => {
    await page.addStyleTag({ content: '.ant-layout-sider, aside { filter: blur(7px) !important; }' });
} };
const product = 'Sản phẩm Test 01';
const search = { type: 'fill', placeholder: 'Tìm kiếm...', value: product };
const productRow = page => page.getByRole('row').filter({ has: page.getByText(product, { exact: true }) });
const expectProduct = { type: 'expect', role: 'cell', name: product, exact: true };
// Có 3 dòng cùng tên "Sản phẩm Test 01" (kể cả biến thể): chọn đúng dòng theo SKU khớp chính xác.
const seedSku = 'DEMO-TEST-SP-01';
const seedRow = page => page.getByRole('row').filter({ has: page.getByText(seedSku, { exact: true }) });

function apiArticle(id, name) {
    const heading = { role: 'heading', name, exact: true };
    return {
        route: `/help/${id}`, role: 'Admin',
        result: `Hiển thị bước “${name}” trong bài hướng dẫn.`,
        steps: [{
            stepIndex: 0, capture: false,
            actions: [
                { type: 'goto', path: `/help/${id}` },
                { type: 'scroll', ...heading },
                { type: 'expect', ...heading },
            ],
        }],
    };
}

async function enableSeedProduct({ page }) {
    const toggle = seedRow(page).getByRole('switch');
    await toggle.waitFor({ state: 'visible' });
    if (await toggle.getAttribute('aria-checked') !== 'true') {
        await toggle.click();
        await page.getByText('Đã hiển thị trên website', { exact: true }).waitFor();
    }
}

// Giá lưu khi rời ô, thứ tự lưu ngay khi đổi. Không gõ từng số để tránh nhiều PUT.
function editNumber(index, value) {
    return { type: 'custom', fn: async ({ page }) => {
        const input = productRow(page).getByRole('spinbutton').nth(index);
        await input.click();
        if ((await input.inputValue()).replaceAll(',', '') !== value) {
            const [saved] = await Promise.all([
                page.waitForResponse(response =>
                    response.request().method() === 'PUT' && /\/products\/\d+$/.test(new URL(response.url()).pathname),
                    { timeout: 6000 }),
                input.fill(value).then(() => input.press('Tab')),
            ]);
            if (!saved.ok()) throw new Error('Không lưu được sản phẩm demo');
        }
    } };
}

async function verifyNumbers({ page }) {
    const inputs = productRow(page).getByRole('spinbutton');
    await inputs.first().waitFor();
    if ((await inputs.first().inputValue()).replaceAll(',', '') !== '120000'
        || await inputs.nth(1).inputValue() !== '1') {
        throw new Error('Giá hoặc thứ tự sau khi tải lại không khớp');
    }
}

export default {
    'WEB-001': apiArticle('WEB-001', '2. Lưu và kiểm tra cấu hình công khai'),
    'WEB-002': apiArticle('WEB-002', '2. Đọc lại thiết lập công khai'),
    'WEB-003': apiArticle('WEB-003', '2. Tra cứu trang chính sách'),
    'WEB-004': apiArticle('WEB-004', '2. Đối chiếu giá trị trên môi trường beta'),
    'WEB-005': apiArticle('WEB-005', '2. Tạo và cập nhật bài'),
    'WEB-006': apiArticle('WEB-006', '2. Ghi danh sách danh mục'),
    'WEB-007': apiArticle('WEB-007', '2. Đối chiếu theo tên tệp'),
    'WEB-010': apiArticle('WEB-010', '2. Đối chiếu dữ liệu blog'),
    'WEB-012': apiArticle('WEB-012', '2. Gửi yêu cầu xuất bản'),
    'WEB-013': apiArticle('WEB-013', '2. Rút xuất bản'),

    'WEB-008': {
        route: '/website-products', role: 'Admin', allowSameOriginWrite: true,
        result: 'Sản phẩm Test 01 nằm trong danh sách đang hiển thị trên website.',
        steps: [
            { stepIndex: 0, file: 'WEB-008-step-01-vi.png', actions: [goProducts, blur, search] },
            { stepIndex: 1, file: 'WEB-008-step-02-vi.png', actions: [{ type: 'custom', fn: enableSeedProduct }] },
            { stepIndex: 2, capture: false, actions: [
                { type: 'click', role: 'button', name: 'Lọc: Đang hiển thị' },
                { type: 'wait', role: 'button', name: 'Đang lọc: Hiển thị' },
                { type: 'expect', role: 'cell', name: seedSku, exact: true },
            ] },
        ],
    },
    'WEB-009': {
        route: '/website-products', role: 'Admin', allowSameOriginWrite: true,
        result: 'Sản phẩm Test 01 có giá website 120.000 và thứ tự 1 sau khi tải lại.',
        steps: [
            { stepIndex: 0, file: 'WEB-009-step-01-vi.png', actions: [goProducts, blur, search, editNumber(0, '120000')] },
            { stepIndex: 1, file: 'WEB-009-step-02-vi.png', actions: [
                editNumber(1, '1'), goProducts, blur, search,
                { type: 'custom', fn: verifyNumbers }, expectProduct,
            ] },
        ],
    },
    'WEB-011': {
        route: '/website-products', role: 'Admin',
        result: 'Nút “Xem website” hiện ở góc phải trang để mở trang sản phẩm trên website của doanh nghiệp (khi công ty đã khai báo Website).',
        steps: [
            // Demo chưa khai báo Website công ty nên nút bị ẩn; chỉ đọc (GET) thông tin công ty được bổ sung website mẫu
            // example.com để hiển thị nút. Không ghi gì vào hệ thống.
            { stepIndex: 0, file: 'WEB-011-step-01-vi.png', actions: [
                { type: 'custom', fn: async ({ page }) => {
                    await page.route('**/api/system/company', async route => {
                        if (route.request().method() !== 'GET') return route.fallback();
                        const response = await route.fetch();
                        const json = await response.json();
                        await route.fulfill({ response, json: { ...json, COMPANY_WEBSITE: 'https://www.example.com' } });
                    });
                } },
                goProducts, blur, search,
            ] },
            { stepIndex: 1, capture: false, actions: [
                { type: 'hover', text: /Xem website/ },
                { type: 'expect', text: /Xem website/ },
            ] },
        ],
    },
    'WEB-014': {
        route: '/orders', role: 'Admin',
        result: 'Tab Đơn hàng lẻ hiển thị danh sách đơn từ website (demo chưa có đơn website nên danh sách trống).',
        steps: [
            { stepIndex: 0, file: 'WEB-014-step-01-vi.png', actions: [
                { type: 'goto', path: '/orders' }, blur,
                { type: 'click', role: 'tab', name: /Đơn hàng lẻ/ },
            ] },
            { stepIndex: 1, capture: false, actions: [
                { type: 'fill', placeholder: 'Tìm kiếm...', value: 'Khách hàng Test 01' },
                { type: 'expect', role: 'row', name: /Trống/ },
            ] },
        ],
    },
};
