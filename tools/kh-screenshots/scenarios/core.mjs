/** Kịch bản Knowledge Hub Lõi. Giữ riêng bước ảnh danh sách và các thao tác video. */
import { createRequire } from 'node:module';
import { executeAction } from '../scenarios.mjs';

const custom = fn => ({ type: 'custom', fn });
const click = (role, name, within) => ({ type: 'click', role, name, within });
const button = (name, within) => click('button', name, within);
const tab = name => click('tab', name);
const fill = (label, value) => ({ type: 'fill', within: 'dialog', label, exact: true, value });
const input = (placeholder, value) => ({ type: 'fill', placeholder, value });
// AntD phủ phần giá trị lên input readonly. Mở bằng khung Select, chỉ chọn mục đang bật.
const select = (label, option) => custom(async ({ page }) => {
    const dialog = page.getByRole('dialog').last();
    const field = dialog.locator('.ant-form-item').filter({ has: page.getByText(label, { exact: true }) });
    const selector = label === 'Chọn Nguyên Liệu...'
        ? dialog.locator('.ant-select-selector').filter({ hasText: label })
        : field.locator('.ant-select-selector');
    await selector.click();
    const options = page.locator('.ant-select-dropdown:visible:not(.ant-select-dropdown-hidden)')
        .locator('.ant-select-item-option:not(.ant-select-item-option-disabled)');
    await (option ? options.filter({ hasText: option }) : options).first().click();
});
const ok = () => button(/^(OK|Đồng ý|Xác nhận)$/i, 'dialog');
const row = rowText => ({ rowText });
const expect = text => ({ type: 'expect', text });
const hover = text => ({ type: 'hover', text });

function lesson(id, route, result, actions, { write = false, login = true, capture = true } = {}) {
    return {
        route, role: 'Admin', requiresLogin: login, maxVideoSeconds: 30, result,
        resultHoldMs: 2000,
        ...(write && { allowSameOriginWrite: true }),
        steps: [
            {
                stepIndex: 0, capture,
                ...(capture && { file: `${id}-step-01-vi.png` }),
                actions: [
                    { type: 'goto', path: route },
                    custom(async ({ page }) => {
                        if (write && new URL(page.url()).origin !== 'https://erp4u-demo.conix.cloud') {
                            throw new Error('Chỉ lưu dữ liệu mẫu trên ERP4U Demo.');
                        }
                        await page.addStyleTag({ content: '.ant-layout-sider { filter: blur(7px) !important; }' });
                    }),
                ],
            },
            { stepIndex: 1, capture: false, actions, settleMs: 0 },
        ],
    };
}

const write = { write: true };
const lead = 'Khách hàng Test 10';
const customer = 'Khách hàng Test 01';
const product = 'Sản phẩm Test 01';
const baseSku = 'DEMO-TEST-SP-01';
const variantSuffix = `TEST-DO-L-${Date.now().toString(36).toUpperCase()}`;
const searchProduct = () => input('Tìm kiếm SKU/Tên...', baseSku);
const openBaseProduct = name => custom(async ({ page }) => {
    // Ô Mã có thêm biểu tượng ngôi sao. So khớp riêng phần chữ, loại mọi SKU con.
    const skuCell = page.getByRole('cell').filter({ has: page.getByText(baseSku, { exact: true }) });
    const action = page.getByRole('row').filter({ has: skuCell }).getByRole('button', { name });
    await action.click();
});
const taskName = `Công việc Test 27-${String(Date.now()).slice(-5)}`;

// Dùng chính dự án mà biểu mẫu vừa gửi, không phụ thuộc bộ lọc của danh sách dự án.
const saveTaskAndOpenProject = custom(async ({ page, ctx }) => {
    const [request] = await Promise.all([
        page.waitForRequest(req => req.method() === 'POST' && new URL(req.url()).pathname === '/api/tasks',
            { timeout: ctx.timeout ?? 20000 }),
        executeAction(page, ok(), ctx),
    ]);
    const projectId = Number(request.postDataJSON().project_id);
    if (!Number.isSafeInteger(projectId) || projectId <= 0) throw new Error('Công việc thiếu mã dự án.');
    await executeAction(page, expect('Tạo công việc thành công'), ctx);
    await executeAction(page, { type: 'goto', path: `/projects/${projectId}` }, ctx);
});

// Chỉ tạo một dòng giả trong bộ nhớ. Dùng ExcelJS đã có ở frontend, không đọc tệp người dùng.
function importSheet(title, headers, values) {
    return [
        hover(title),
        custom(async ({ page }) => {
            const card = page.locator('.ant-card').filter({ has: page.getByText(title, { exact: true }) }).last();
            await card.getByRole('button', { name: /Mở Công Cụ Import/i }).click();
        }),
        { type: 'wait', text: `Import Excel: ${title}`, exact: true },
        custom(async ({ page }) => {
            const { Workbook } = createRequire(new URL('../../../frontend/package.json', import.meta.url))('exceljs');
            const workbook = new Workbook();
            const sheet = workbook.addWorksheet('Demo');
            sheet.addRows([headers, values]);
            await page.getByRole('dialog').locator('input[type=file]').setInputFiles({
                name: 'Demo.xlsx',
                mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                buffer: await workbook.xlsx.writeBuffer(),
            });
        }),
        expect('Import Hoàn Tất'),
    ];
}

const nextSheet = () => [button(/Đóng/, 'dialog'), { type: 'wait', role: 'dialog', state: 'hidden' }];
const content = value => custom(async ({ page }) => {
    const editor = page.getByRole('dialog').locator('[contenteditable="true"]').first();
    await editor.click();
    await page.keyboard.insertText(value);
});

export default {
    // Phiên Admin do capture tạo trước khi quay. Không hiện thông tin đăng nhập của tài khoản mẫu.
    'COR-001': lesson('COR-001', '/', 'Trang chủ chào người dùng sau khi đăng nhập Demo.', [
        hover(/Xin chào,/), expect(/Xin chào,/),
    ], { capture: false }),
    'COR-002': lesson('COR-002', '/forgot-password', 'Biểu mẫu khôi phục đã có email mẫu, sẵn sàng gửi yêu cầu.', [
        { type: 'fill', label: 'Email tài khoản', value: 'demo02@example.com' },
        hover('Gửi yêu cầu'), { type: 'expect', role: 'button', name: 'Gửi yêu cầu' },
    ], { login: false, capture: false }),
    'COR-003': lesson('COR-003', '/profile', 'Hồ sơ hiển thị thông tin liên hệ hoặc hướng dẫn liên kết nhân viên.', [
        hover(/^Email$|Tài khoản của bạn chưa được liên kết/),
        expect(/^SĐT$|Tài khoản của bạn chưa được liên kết/),
    ]),
    'COR-004': lesson('COR-004', '/users', 'Danh sách người dùng hiển thị cột trạng thái kích hoạt.', [
        hover('Thêm User'), { type: 'expect', role: 'columnheader', name: 'Trạng thái' },
    ]),
    'COR-005': lesson('COR-005', '/users/groups', 'Ma trận quyền của nhóm mới hiển thị để đối chiếu trước khi lưu.', [
        button(/Tạo Nhóm Mới/), fill('Tên Nhóm', 'Nhóm Test 05'), expect('Ma trận phân quyền'),
    ]),
    'COR-007': lesson('COR-007', '/system/rbac', 'Báo cáo sẵn sàng thực thi cho biết số route bị ảnh hưởng.', [
        tab(/Sẵn sàng bật thực thi/), expect(/Tổng số route sẽ bị ảnh hưởng/),
    ]),
    'COR-008': lesson('COR-008', '/system/logs', 'Nhật ký hoạt động sau khi làm mới hiển thị chi tiết thay đổi.', [
        tab(/Nhật ký hoạt động/), button(/Làm mới/),
        { type: 'expect', role: 'columnheader', name: 'Chi tiết thay đổi' },
    ]),
    'COR-010': lesson('COR-010', '/sales', 'CRM xác nhận tạo Lead mới thành công.', [
        tab(/Leads/), button(/Tạo lead mới/i), button(/Thêm KH Mới/),
        fill('Tên KH', lead), fill('SĐT', '0900000010'), ok(), expect('Tạo Lead thành công!'),
    ], write),
    'COR-011': lesson('COR-011', '/customers', 'Hệ thống xác nhận đã lưu phân loại khách hàng và người liên hệ.', [
        input('Tìm kiếm...', lead), button(/^edit$/i, row(lead)),
        tab(/Thông tin khách hàng/i), select('Phân Loại', /^Khách Hàng$/), tab(/^Liên hệ$/), button(/Thêm liên hệ/),
        { ...input('Họ Tên', 'Liên hệ Test 11'), last: true }, ok(), expect('Cập nhật thành công'),
    ], write),
    'COR-012': lesson('COR-012', '/customers', 'Chân dung 360° hiển thị thống kê đơn hàng của khách hàng mẫu.', [
        input('Tìm kiếm...', customer), button(/^robot$/i, row(customer)), expect('Đơn hàng (SO)'),
    ]),
    'COR-014': lesson('COR-014', '/orders', 'Phiếu thu hiển thị số tiền dư và lựa chọn tạo Credit, chưa ghi thu.', [
        button(/^edit$/i, row(/DEMO-S02-SO|Khách hàng Test 01|SO-2026-001/i)),
        tab(/^(Thanh toán|TT)$/i), button(/Tạo thanh toán/i),
        custom(async ({ page }) => {
            const amount = page.getByRole('dialog').last().getByRole('spinbutton').first();
            const remaining = Number((await amount.inputValue()).replace(/[^0-9]/g, ''));
            await amount.fill(String(remaining + 100000));
            await amount.blur();
        }),
        click('radio', /Tạo Credit/), expect(/Số tiền dư:/),
    ]),
    'COR-015': lesson('COR-015', '/suppliers', 'Hệ thống xác nhận đã tạo nhà cung cấp nguyên phụ liệu.', [
        button(/Thêm Mới/), fill('Mã NCC', 'NCC-TEST-15'), fill('Tên Nhà Cung Cấp', 'Công ty Test 15'),
        button(/Lưu Thông Tin/), expect(/^Thành công$/),
    ], write),
    'COR-016': lesson('COR-016', '/suppliers', 'Bảng giá nhà cung cấp xác nhận đã lưu giá nhập nguyên liệu.', [
        input('Tìm kiếm...', 'Công ty Test 15'), button(/^dollar$/i, row(/Công ty Test 15/i)),
        tab(/Bảng giá & Nguyên liệu/), select('Chọn Nguyên Liệu...'),
        input('Giá nhập', '15000'), button(/Lưu Giá/), expect('Đã lưu giá'),
    ], write),
    'COR-017': lesson('COR-017', '/products', 'Hồ sơ sản phẩm mới mở ở bước thiết lập BOM và quy trình.', [
        button(/Thêm Mới/), fill('Mã Sản Phẩm (SKU)', 'SP-TEST-17'), fill('Tên Sản Phẩm', 'Sản phẩm Test 17'),
        button(/Tạo Sản Phẩm & Tiếp tục/), expect('Đã tạo sản phẩm mới thành công. Vui lòng thiết lập BOM/Quy trình.'),
    ], write),
    'COR-018': lesson('COR-018', '/products', `Thông báo xác nhận tạo biến thể ${baseSku}_${variantSuffix}.`, [
        searchProduct(), openBaseProduct(/^fork$/i), fill('Hậu tố SKU Biến thể', variantSuffix),
        fill('Hậu tố Tên Biến thể', 'Đỏ, Size L'), fill('Màu sắc (Mặt trước)', 'Đỏ'),
        fill('Màu sắc (Mặt sau)', 'Trắng'), fill('Kích thước (Size)', 'L'),
        fill('Logo (Hình in/Thêu)', 'Logo Demo'), fill('Design (Thiết kế)', 'Mẫu Demo 18'),
        button(/Tạo & Sao chép BOM/), { ...expect(`Đã tạo biến thể mới: ${baseSku}_${variantSuffix}`), exact: true },
    ], write),
    'COR-019': lesson('COR-019', '/combos', 'Hệ thống xác nhận đã lưu combo và giá thành.', [
        button(/Tạo Combo/), fill('Mã Combo', 'CB-TEST-19'), fill('Tên Combo', 'Combo Test 19'),
        input('Nhập giá bán...', '200000'), button(/Thêm sản phẩm/),
        { type: 'select', within: 'dialog', role: 'combobox', search: product, option: /Sản phẩm Test 01/i },
        input('SL', '2'), button(/Lưu Combo/), expect(/Đã lưu Combo/),
    ], write),
    'COR-020': lesson('COR-020', '/categories', 'Danh mục mới được lưu với biên lợi nhuận mặc định 30%.', [
        button(/Thêm Danh Mục/), fill('Mã Danh Mục', 'DM-TEST-20'), fill('Tên Danh Mục', 'Danh mục Test 20'),
        ok(), expect('Thành công. Giá sản phẩm sẽ được tự động cập nhật!'),
    ], write),
    'COR-021': lesson('COR-021', '/manufacturers', 'Hệ thống xác nhận đã thêm xưởng chuyên gia công.', [
        button(/Thêm Xưởng/), fill('Mã', 'XUONG-TEST-21'), fill('Tên', 'Xưởng Test 21'), ok(), expect(/^Thành công$/),
    ], write),
    'COR-022': lesson('COR-022', '/packing-specs', 'Hệ thống xác nhận thêm quy cách đóng gói 5 bộ mỗi kiện.', [
        button(/Thêm Quy Cách Mới/), fill('Tên quy cách đóng gói', 'Demo 05 bộ/kiện'),
        fill('Số lượng SP trong 1 kiện', '5'), fill('Dài (cm)', '50'), fill('Rộng (cm)', '40'),
        fill('Cao (cm)', '25'), ok(), expect('Đã thêm quy cách đóng gói mới'),
    ], write),
    'COR-023': lesson('COR-023', '/products', 'Thẻ Logistics xác nhận đã lưu chi phí bao bì cho sản phẩm.', [
        searchProduct(), openBaseProduct(/^edit$/i), tab(/Logistics & Khác/),
        { ...input('VD: Hộp giấy, Vận chuyển, Điện...', 'Bao bì Test 23'), within: { role: 'tabpanel', name: /Logistics & Khác/ } },
        { ...fill('Chi phí / 1 Sản phẩm', '5000'), within: { role: 'tabpanel', name: /Logistics & Khác/ } },
        button(/Thêm Chi Phí/), expect('Đã lưu chi phí'),
    ], write),
    'COR-024': lesson('COR-024', '/upload', 'Hai lượt nhập khách hàng và nhà cung cấp từ Excel đều hoàn tất.', [
        ...importSheet('5. Khách Hàng (CRM)', ['Code', 'Name', 'Type'], ['KH-TEST-24', 'Khách hàng Test 24', 'CUSTOMER']),
        ...nextSheet(),
        ...importSheet('6. Nhà Cung Cấp', ['Code', 'Name', 'Type'], ['NCC-TEST-24', 'Công ty Test 24', 'MATERIAL']),
    ], write),
    'COR-025': lesson('COR-025', '/upload', 'Công cụ Excel báo hoàn tất nhập sản phẩm mẫu.', [
        ...importSheet('2. Sản Phẩm', ['SKU', 'Name'], ['SP-TEST-25', 'Sản phẩm Test 25']),
    ], write),
    'COR-026': lesson('COR-026', '/upload', 'Excel xác nhận nhập nguyên liệu và định mức BOM cho sản phẩm mẫu.', [
        ...importSheet('2. Sản Phẩm', ['SKU', 'Name'], ['SP-TEST-26', 'Sản phẩm Test 26']),
        ...nextSheet(),
        ...importSheet('1. Nguyên Liệu', ['Code', 'Name', 'Unit'], ['NL-TEST-26', 'Nguyên liệu Test 26', 'm']),
        ...nextSheet(),
        ...importSheet('3. Định Mức (BOM)', ['ProductSKU', 'MaterialCode', 'Quantity'], ['SP-TEST-26', 'NL-TEST-26', 2]),
    ], write),
    'COR-027': lesson('COR-027', '/workspace', 'Nhật ký xác nhận đã dừng và ghi thời gian cho công việc mới.', [
        tab(/Công việc & Nhắc nhở/), button(/Thêm Công Việc/), fill('Tên công việc', taskName),
        select('Dự án'), saveTaskAndOpenProject,
        { type: 'wait', role: 'button', name: /Quay lại danh sách dự án/i }, tab(/Công việc/i),
        button(/Bắt đầu làm/, row(taskName)), button(/Dừng/, row(taskName)), button(/^Lưu$/, 'dialog'),
        expect('Đã dừng và ghi lại thời gian làm việc'),
    ], write),
    'COR-028': lesson('COR-028', '/workspace?tab=discussions', 'Không gian làm việc xác nhận tạo thảo luận mới.', [
        tab(/Thảo luận/), button(/Thảo luận mới/), input('Nhập tiêu đề thảo luận...', 'Thảo luận Test 28'),
        custom(async ({ page, ctx }) => {
            const dialog = page.getByRole('dialog', { name: /Bắt đầu thảo luận mới/i });
            const field = dialog.locator('.ant-form-item').filter({ has: page.getByText('Nội dung', { exact: true }) });
            // CKEditor khởi tạo bất đồng bộ. Chỉ tìm trong trường nội dung để tránh ô tiêu đề.
            const editor = field.getByRole('textbox')
                .or(field.locator('textarea:visible, [contenteditable="true"]:visible'));
            await editor.waitFor({ state: 'visible', timeout: ctx.timeout ?? 20000 });
            await editor.click();
            await page.keyboard.insertText('Demo 28: Trao đổi về lịch kiểm kho.');
            await editor.blur();
        }),
        button(/Tạo thảo luận/, 'dialog'),
        expect('Đã tạo thảo luận thành công'),
    ], write),
    'COR-031': lesson('COR-031', '/workspace?tab=discussions', 'Thông báo “Đã gửi bình luận” xuất hiện và bình luận mới hiển thị trong thảo luận.', [
        tab(/Thảo luận/),
        custom(async ({ page }) => {
            // Mở thảo luận mẫu có sẵn (seed DEMO-S10) trên bản demo.
            const card = page.locator('li').filter({ hasText: 'DEMO-S10 Thảo luận dự án Test' }).first();
            await card.getByRole('button', { name: /Xem chi tiết/ }).click();
        }),
        custom(async ({ page, ctx }) => {
            // Trình soạn thảo khởi tạo bất đồng bộ; lấy ô soạn thảo cuối trang (dưới tiêu đề “Gửi bình luận”).
            const editor = page.locator('[contenteditable="true"]:visible').last();
            await editor.waitFor({ state: 'visible', timeout: ctx.timeout ?? 20000 });
            await editor.click();
            await page.keyboard.insertText('Đã kiểm tra bản demo');
        }),
        button('Gửi bình luận'),
        expect('Đã gửi bình luận'),
    ], write),
    'COR-029': lesson('COR-029', '/announcements', 'Thông báo mẫu đã được tạo ở trạng thái chưa kích hoạt.', [
        button(/Tạo thông báo/), input('Tiêu đề thông báo', 'Bảng tin Test 29'),
        content('Demo 29: Lịch kiểm kho thử nghiệm.'),
        custom(async ({ page }) => {
            const active = page.getByRole('dialog').getByRole('switch', { name: 'Kích hoạt' });
            if (await active.isChecked()) await active.click();
            await page.getByRole('dialog').getByRole('switch', { name: 'Kích hoạt', checked: false }).waitFor();
        }),
        button(/^Lưu$/, 'dialog'), expect('Tạo thông báo mới thành công'),
    ], write),
    'COR-030': lesson('COR-030', '/', 'Bảng thông báo mở ở đầu trang với thao tác Đọc hết.', [
        { type: 'wait', text: /Xin chào,/ }, click('img', /^bell$/i),
        custom(async ({ page, ctx, settle }) => {
            const panel = page.locator('.ant-popover:visible').filter({ hasText: 'Đọc hết' });
            await panel.waitFor({ state: 'visible' });
            await settle();
            if (!await panel.isVisible()) await executeAction(page, click('img', /^bell$/i), ctx);
            await panel.getByText('Thông báo', { exact: true }).hover();
        }),
        { type: 'expect', within: { role: 'tooltip' }, role: 'button', name: /Đọc hết/ },
    ]),
};
