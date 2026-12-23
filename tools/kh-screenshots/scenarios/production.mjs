/** Kịch bản Sản xuất. Chỉ ghi trên dữ liệu Demo và lệnh do chính bài tạo. */
const dialog = page => page.getByRole('dialog').last();
const button = (scope, name) => scope.getByRole('button', { name, exact: typeof name === 'string' });
const row = (scope, name) => scope.getByRole('row', { name });
async function tab(scope, name) {
    const target = scope.getByRole('tab', { name });
    await target.click();
    // Tab cuối của PFO có thể bị thanh cuộn tab che một phần nên chuột không chọn được.
    if (await target.getAttribute('aria-selected') !== 'true') await target.evaluate(node => node.click());
}
const unique = prefix => `DEMO-${prefix}-${Date.now().toString().slice(-8)}`;
const expect = (text, within) => ({ type: 'expect', text, within });
const custom = fn => ({ type: 'custom', fn: ({ page, settle }) => fn(page, settle) });

async function choose(page, input, pattern, search) {
    await input.locator('xpath=ancestor::div[contains(concat(" ", @class, " "), " ant-select ")][1]').click();
    if (search) await input.fill(search);
    const options = page.locator('.ant-select-dropdown:visible .ant-select-item-option:not(.ant-select-item-option-disabled)');
    await options.filter({ hasText: pattern }).first().click();
}

async function confirmPopup(page, name = /^(OK|Đồng ý|Xác nhận)$/i) {
    await button(page.locator('.ant-popconfirm:visible'), name).click();
}

// Chỉ quay video. Giữ khung cuối trong thời gian thông báo thành công còn hiện.
function scenario(route, result, actions, outcome, write = false) {
    return {
        route, role: 'Admin', result, maxVideoSeconds: 30, resultHoldMs: 1500,
        ...(write ? { allowSameOriginWrite: true } : {}),
        steps: [{
            stepIndex: 0, capture: false,
            actions: [{ type: 'goto', path: route }, ...actions.map(custom), outcome],
        }],
    };
}

const product = (sku, icon = 'edit') => async page => {
    await page.getByPlaceholder('Tìm kiếm SKU/Tên...').fill(sku);
    const target = page.getByRole('row').filter({ has: page.getByText(sku, { exact: true }) });
    await target.getByRole('button', { name: icon, exact: true }).click();
};

const pfo = code => async (page, settle) => {
    await tab(page, /Kanban Theo Dõi/);
    await page.getByPlaceholder(/Tìm kiếm theo mã Lệnh KHSX/).fill(code);
    await page.getByText(code, { exact: true }).click();
    await dialog(page).getByText(new RegExp('Chi Tiết Lệnh SX: ' + code)).waitFor();
    await settle();
};

const openS04 = pfo('DEMO-S04-PFO');
// Demo không có PFO seed ở giai đoạn ghi QC: chọn PFO đang chuẩn bị NPL (mã PFO-BK-*).
const openQcPfo = async (page, settle) => {
    await tab(page, /Kanban Theo Dõi/);
    const tag = page.getByText(/^(MATERIAL_PREP|IN_PRODUCTION|QC)$/).first();
    const card = tag.locator('xpath=ancestor::*[contains(., "Đơn hàng:")][1]');
    const code = (await card.innerText()).match(/PFO-[\w-]+/)[0];
    await page.getByText(code, { exact: true }).click();
    await dialog(page).getByText(new RegExp('Chi Tiết Lệnh SX: ' + code)).waitFor();
    await settle();
};
const orderTab = page => tab(page, /^Lệnh sản xuất/);

// Lệnh S03 trong seed đã hoàn tất. Tạo mã riêng để không huỷ/nhập kho nhầm lệnh.
async function createOrder(page, { start = false, linked = false } = {}) {
    const code = unique('LSX');
    if (linked) await button(dialog(page), /Tạo Lệnh SX/).click();
    else await button(page, /Tạo Lệnh Sản Xuất/).click();
    const form = dialog(page);
    await form.getByPlaceholder(/VD: LSX-/).fill(code);
    await form.getByLabel('Số lượng sản xuất').fill('1');
    const sku = linked ? 'DEMO-S04-SP' : 'DEMO-S03-SP';
    await choose(page, form.getByLabel('Sản phẩm / SKU sản xuất'), new RegExp('^' + sku + ' —'), sku);
    await button(form, 'Tạo Lệnh Sản Xuất').click();
    await page.getByText(new RegExp('Đã tạo lệnh sản xuất ' + code)).waitFor();
    await page.getByPlaceholder(/Tìm mã lệnh, SKU/).fill(code);
    const order = row(page, new RegExp(code));
    await order.waitFor();
    if (start) {
        await button(order, /Bắt đầu/).click();
        await confirmPopup(page, 'Bắt đầu');
        await button(order, /Hoàn tất/).waitFor();
    }
    return order;
}

async function recordQc(page, settle, inProcess) {
    const drawer = dialog(page);
    await tab(drawer, /Kiểm tra chất lượng/);
    await choose(page, drawer.getByLabel('Giai đoạn'), inProcess ? /^QC giữa công đoạn$/ : /^QC đầu mẫu$/);
    if (inProcess) await choose(page, drawer.getByRole('combobox', { name: 'Công đoạn', exact: true }), /./);
    await choose(page, drawer.getByLabel('Kết quả'), /^Đạt$/);
    for (const [label, value] of [['SL kiểm', '1'], ['SL đạt', '1'], ['SL loại', '0']]) {
        await drawer.getByLabel(label).fill(value);
    }
    await drawer.getByLabel('Ghi chú').fill(inProcess ? 'Demo 01 giữa công đoạn' : 'Demo 01 đầu mẫu');
    await button(drawer, 'Lưu kết quả QC').click();
    await page.getByText('Đã lưu kết quả QC').waitFor();
    await drawer.getByText(inProcess ? 'Demo 01 giữa công đoạn' : 'Demo 01 đầu mẫu', { exact: true }).first().scrollIntoViewIfNeeded();
}

async function gcTab(page) {
    await tab(page, /^Gia Công$/);
    await page.getByRole('checkbox', { name: 'Ẩn PO đã giao đủ' }).uncheck();
    await tab(page, /^Nhà cung cấp Test 04 \(/);
}
const gcOrder = page => row(page, /Nhà cung cấp Test 04/).filter({ hasText: /PO-GC-PFO/ });
async function openIssue(page, settle) {
    await button(gcOrder(page), 'car').click();
    await dialog(page).getByText(/Xuất Kho NPL Gia Công/).waitFor();
    await settle();
}

export default {
    'PRD-001': scenario('/products', 'Đã lưu dòng NPL mới vào BOM của DEMO-S04-SP (thông báo “Đã lưu BOM”).', [
        product('DEMO-S04-SP'),
        async page => {
            const form = dialog(page);
            await tab(form, /BOM \(Nguyên liệu\)/);
            await choose(page, form.getByRole('combobox').first(), /DEMO-S03-NPL/, 'DEMO-S03-NPL');
            await form.getByRole('spinbutton').first().fill('1');
            await button(form, /Thêm$/).click();
        },
    ], expect('Đã lưu BOM'), true),

    'PRD-010': scenario('/products', 'Đã lưu thông số rập của DEMO-S04-SP (thông báo “Lưu sơ đồ rập thành công”).', [
        product('DEMO-S04-SP'),
        async page => {
            const form = dialog(page);
            await tab(form, /Sơ đồ & Định mức/);
            await form.locator('#fabric_width').fill('150');
            await button(form, /Thêm chi tiết/).click();
            await form.getByPlaceholder('Vd: Thân trước').last().fill('Chi tiết Demo 01');
            const piece = form.getByRole('row').filter({ has: page.getByPlaceholder('Vd: Thân trước') }).last().getByRole('spinbutton');
            for (const [i, value] of ['50', '40', '2'].entries()) await piece.nth(i).fill(value);
            await button(form, /Tự động tính từ chi tiết/).click();
            await button(form, /Lưu Thông Tin Rập/).click();
        },
    ], expect('Lưu sơ đồ rập thành công'), true),

    'PRD-011': scenario('/planning', 'Đã phát hành PFO mới từ một đơn bán Khách hàng Test 01 (thông báo “Đã phát hành Lệnh SX (PFO)”).', [
        async page => {
            await tab(page, /Danh sách cần lập KHSX/);
            await row(page, /Khách hàng Test 01/).first().getByRole('checkbox').check();
            await button(page, /Lập Kế Hoạch \(1\)/).click();
            const form = dialog(page);
            await form.getByPlaceholder('Ngày bắt đầu').click();
            await page.keyboard.type('2027-01-05');
            await page.keyboard.press('Enter');
            await page.keyboard.type('2027-01-12');
            await page.keyboard.press('Enter');
            await button(form, /^(OK|Đồng ý)$/).click();
        },
    ], expect('Đã phát hành Lệnh SX (PFO)'), true),

    'PRD-017': scenario('/planning', 'Chi tiết PFO hiển thị khối “Chi Phí Thực Tế (Từ PO)” để đối chiếu với dự tính theo BOM.', [
        openS04,
        async page => { await dialog(page).getByText('Chi Phí Thực Tế (Từ PO)').scrollIntoViewIfNeeded(); },
    ], expect('Chi Phí Thực Tế (Từ PO)', 'dialog')),

    'PRD-025': scenario('/qc', 'Phiếu QC Demo được hoàn thành với 10/10 sản phẩm đạt (thông báo hoàn thành).', [
        async page => {
            await tab(page, /Danh sách Phiếu QC/);
            await button(page, /Tạo Phiếu QC/).click();
            const form = dialog(page);
            await choose(page, form.getByLabel('Loại kiểm tra'), /^Thành phẩm$/);
            await form.getByLabel('Tổng SL kiểm').fill('10');
            await form.getByLabel('Ghi chú').fill('Kiểm tra Demo 01');
            const [response] = await Promise.all([
                page.waitForResponse(r => r.request().method() === 'POST' && /\/qc\/?$/.test(new URL(r.url()).pathname)),
                button(form, 'Tạo Phiếu').click(),
            ]);
            const { code } = await response.json();
            if (!/^QC-[\d-]+$/.test(code)) throw new Error('Không xác định được mã phiếu QC Demo');
            await button(row(page, new RegExp(code)), 'eye').click();
            await button(form, /Bắt đầu Kiểm Tra/).click();
            await form.getByText('Đang kiểm').first().waitFor();
            await button(form, /Hoàn thành$/).click();
            const finish = dialog(page);
            const counts = finish.getByRole('spinbutton');
            await counts.nth(0).fill('10');
            await counts.nth(1).fill('10');
            await button(finish, 'Xác nhận').click();
        },
    ], expect(/hoàn thành|Hoàn thành kiểm tra/i), true),

    'PRD-032': scenario('/qc', 'Đã lưu bộ tiêu chí Demo dùng AQL mức II.', [
        async page => {
            await tab(page, /Bộ tiêu chí QC/);
            await button(page, /Tạo bộ tiêu chí/).click();
            const form = dialog(page);
            await form.getByLabel('Mã', { exact: true }).fill(unique('AQL'));
            await form.getByLabel('Tên', { exact: true }).fill('Bộ tiêu chí Demo 01');
            await choose(page, form.getByLabel(/Mức kiểm/), /^II$/);
            await button(form, /Thêm tiêu chí/).click();
            await form.getByLabel('Tên tiêu chí').fill('Đường may Demo 01');
            await button(form, /Lưu bộ tiêu chí/).click();
        },
    ], expect('Đã lưu bộ tiêu chí QC.'), true),

    'PRD-002': scenario('/planning', 'Bảng nhu cầu NPL hiển thị vật tư Demo sau khi tính BOM theo SO.', [
        pfo('DEMO-S03-PFO'),
        async page => {
            await button(dialog(page), /Tính BOM theo SO/).click();
            const confirm = button(page, /Xác nhận & Tính toán/);
            const success = page.getByText(/Đã nổ BOM thành công|Đã bóc tách BOM thành công/);
            await confirm.or(success).first().waitFor();
            if (await confirm.isVisible()) await confirm.click();
            await success.waitFor();
            await tab(dialog(page), /^Nhu cầu NPL$/);
        },
    ], expect(/Phân tích nhu cầu vật tư/, 'dialog'), true),

    'PRD-003': scenario('/products', 'Đã lưu bán thành phẩm Demo với NPL lấy từ BOM của sản phẩm.', [
        product('DEMO-S04-SP'),
        async page => {
            const form = dialog(page);
            await tab(form, /Bán Thành Phẩm/);
            await button(form, /Thêm Bán Thành Phẩm/).first().click();
            await form.getByPlaceholder('Vd: Lót túi trước...').last().fill('Bán thành phẩm Demo 01');
            await button(form, /Lấy NPL từ BOM/).last().click();
            await page.getByText('Đã lấy NPL từ BOM').waitFor();
            await button(form, /Lưu Bán Thành Phẩm/).click();
        },
    ], expect('Đã lưu toàn bộ thiết lập Bán Thành Phẩm!'), true),

    'PRD-006': scenario('/products', 'Thông báo số dòng BOM đã sao chép từ DEMO-S03-SP sang SKU Demo mới.', [
        async page => {
            // Sao chép thay thế BOM đích, vì vậy dùng SKU mới chưa có định mức.
            await button(page, /Thêm Mới/).click();
            const form = dialog(page);
            await form.getByLabel('Mã Sản Phẩm (SKU)').fill(unique('BOM'));
            await form.getByLabel('Tên Sản Phẩm').fill('Sản phẩm Demo 01');
            await form.getByLabel('ĐVT').fill('Cái');
            await button(form, /Tạo Sản Phẩm & Tiếp tục/).click();
            await page.getByText(/Đã tạo sản phẩm mới thành công/).waitFor();
            await tab(form, /Quản lý Biến thể/);
            // Form.Item nguồn không có name nên nhãn không liên kết với input.
            const source = form.locator('.ant-form-item').filter({ hasText: 'Chọn SP Nguồn' });
            await choose(page, source.getByRole('combobox'), /^DEMO-S03-SP\s/, 'DEMO-S03-SP');
            await button(form, /Copy BOM/).click();
        },
    ], expect(/Đã sao chép [1-9]\d* dòng BOM từ DEMO-S03-SP sang DEMO-BOM-\d+/), true),

    'PRD-007': scenario('/products', 'Giá vốn mới của DEMO-S03-SP hiển thị bằng đồng.', [
        product('DEMO-S03-SP', 'dollar'),
    ], expect(/Giá vốn mới: .+ ₫/), true),

    'PRD-008': scenario('/products', 'Đã lưu công đoạn May Test 03 và chi phí gia công trên sản phẩm Demo.', [
        product('DEMO-S04-SP'),
        async page => {
            const form = dialog(page);
            await tab(form, /Quy Trình Gia Công/);
            await choose(page, form.getByLabel('Loại Công Đoạn'), /^Công đoạn May Test 03$/);
            await choose(page, form.getByLabel('Nhà Gia Công'), /^Nhà cung cấp Test 04$/);
            await form.getByLabel(/Chi phí \(₫\)/).fill('1000');
            await button(form, /Thêm$/).click();
        },
    ], expect('Đã lưu Quy trình'), true),

    'PRD-009': scenario('/processes', 'Hệ thống xác nhận tạo công đoạn May Demo 01 thành công.', [
        async page => {
            await button(page, /Thêm Công Đoạn/).click();
            const form = dialog(page);
            await form.getByPlaceholder('VD: P_MAY, P_THEU').fill(unique('MAY').replaceAll('-', '_'));
            await form.getByPlaceholder('VD: May vắt sổ').fill('May Demo 01');
            await form.getByPlaceholder('VD: Cái, Giờ, Đường may').fill('Cái');
            await button(form, /^(OK|Đồng ý|Xác nhận)$/i).click();
        },
    ], expect('Thành công'), true),

    // Dòng thiếu trên demo là BTP ngoài định mức nên không gửi yêu cầu bổ sung; chỉ đối chiếu tồn với định mức.
    'PRD-014': scenario('/purchasing', 'Bảng NPL cần giao cho xưởng hiển thị định mức, đã xuất và tồn kho của DEMO-S04-NPL để đối chiếu.', [
        gcTab, openIssue,
        async page => {
            await row(dialog(page), /DEMO-S04-NPL/).first().scrollIntoViewIfNeeded();
        },
    ], expect('DEMO-S04-NPL', 'dialog')),

    'PRD-016': scenario('/planning', 'Đã lưu phân công Nhà cung cấp Test 04 cho công đoạn của PFO Demo.', [
        openS04,
        async page => {
            const drawer = dialog(page);
            await tab(drawer, /Quy trình gia công/);
            // Chỉ thao tác khi PFO có đúng một công đoạn mẫu.
            const step = drawer.getByPlaceholder('Tên công đoạn...');
            await step.waitFor();
            if (await step.inputValue() !== 'Công đoạn May Test 04') throw new Error('Sai công đoạn Demo');
            const routing = drawer.getByRole('row').filter({ has: page.getByPlaceholder('Tên công đoạn...') });
            await choose(page, routing.getByRole('combobox'), /Nhà cung cấp Test 04/);
            await button(drawer, /Lưu Phân Công/).click();
        },
    ], expect(/Đã cập nhật quy trình gia công đa xưởng|Đã lưu phân công xưởng gia công/), true),

    'PRD-018': scenario('/purchasing', 'Lịch sử xuất kho ghi nhận phiếu NPL của xưởng Demo đã giao.', [
        gcTab, openIssue,
        async page => {
            const form = dialog(page);
            const delivered = row(form, /DEMO-S04-PXK/).locator('.ant-tag').filter({ hasText: /^Đã giao$/ });
            if (!(await delivered.isVisible())) {
                await form.getByText('Chưa có phiếu xuất kho nào').waitFor();
                await button(row(form, /DEMO-S0[34]-NPL/).first(), 'Max').click();
                await button(form, /Tạo Phiếu Xuất Kho/).click();
                await page.getByText('Đã tạo phiếu xuất kho NPL thành công').waitFor();
                const draft = row(form, /Nháp/).filter({ has: button(page, /Xuất$/) });
                const code = (await draft.getByRole('cell').first().innerText()).trim();
                if (!/^[\w-]+$/.test(code)) throw new Error('Không xác định được phiếu xuất Demo');
                await button(draft, /Xuất$/).click();
                await confirmPopup(page);
                await button(row(form, new RegExp(code)), /Đã giao/).click();
                await page.getByText('Đã đánh dấu giao xong').waitFor();
                await row(form, new RegExp(code)).locator('.ant-tag').filter({ hasText: /^Đã giao$/ }).waitFor();
            }
            await form.getByText('Lịch sử Phiếu Xuất Kho').scrollIntoViewIfNeeded();
        },
    ], expect(/^Đã giao$/, 'dialog'), true),

    // Gate 4 có thể xoá hàng loạt chứng từ nháp cũ. Đối chiếu PO đã phát hành.
    'PRD-020': scenario('/planning', 'Tab PO_GC hiển thị mã PO gia công đã phát hành cho PFO Demo.', [
        openS04,
        async page => {
            await tab(dialog(page), /Quy trình gia công/);
            await tab(dialog(page), /^Nhu cầu NPL$/);
            await tab(dialog(page), 'PO_GC');
        },
    ], expect(/^PO-GC-PFO/, 'dialog')),

    // Phiếu nhập GC trên demo có dữ liệu giao không hợp lệ nên chỉ mở màn hình xác nhận, không bấm xác nhận.
    'PRD-022': scenario('/inventory', 'Màn hình xác nhận nhận hàng & nhập kho của phiếu nhập từ PO gia công (dừng trước bước xác nhận).', [
        async page => {
            await tab(page, /Nhập chờ duyệt/);
            const receipt = row(page, /PO-GC-PFO/).first();
            await button(receipt, /Nhập Kho/).click();
            await dialog(page).getByText(/Xác nhận nhận hàng & Nhập kho/).waitFor();
        },
    ], expect(/Xác nhận nhận hàng & Nhập kho PNK/, 'dialog')),

    'PRD-026': scenario('/qc', 'Chi tiết QC hiển thị dòng lỗi đường may lệch và hướng xử lý Sửa lại.', [
        async page => {
            await tab(page, /Danh sách Phiếu QC/);
            await button(page, /Tạo Phiếu QC/).click();
            const form = dialog(page);
            await choose(page, form.getByLabel('Loại kiểm tra'), /^Thành phẩm$/);
            await form.getByLabel('Tổng SL kiểm').fill('10');
            await form.getByLabel('Ghi chú').fill('Kiểm tra Demo 01');
            // Chỉ mở phiếu vừa tạo, không chọn theo vị trí trong bảng.
            const [response] = await Promise.all([
                page.waitForResponse(r => r.request().method() === 'POST' && /\/qc\/?$/.test(new URL(r.url()).pathname)),
                button(form, 'Tạo Phiếu').click(),
            ]);
            const { code } = await response.json();
            if (!/^QC-[\d-]+$/.test(code)) throw new Error('Không xác định được mã phiếu QC Demo');
            await button(row(page, new RegExp(code)), 'eye').click();
            await button(form, /Bắt đầu Kiểm Tra/).click();
            await button(form, /Thêm Lỗi/).click();
            await choose(page, form.getByLabel('Loại lỗi'), /^Đường may lệch$/);
            await form.getByLabel('Số lượng lỗi').fill('1');
            await form.getByLabel('Mô tả chi tiết').fill('Đường may Demo 01');
            await choose(page, form.getByLabel('Hành động xử lý'), /^Sửa lại$/);
            await button(form, 'Thêm').click();
            await page.getByText('Đã thêm lỗi').waitFor();
        },
    ], expect('Sửa lại', { rowText: /Đường may lệch.*Đường may Demo 01/ }), true),

    'PRD-030': scenario('/production-dashboard', 'Báo cáo gia công hiển thị tổng số lượng giao và số lượng hoàn thành.', [
        async page => {
            await tab(page, /Chất lượng/);
            await tab(page, /^Gia công$/);
        },
    ], expect('Tổng SL giao')),

    'PRD-031': scenario('/routes', 'Cấu hình sản phẩm Demo hiển thị tên công đoạn đã lưu.', [
        async page => {
            const target = row(page, /\bDEMO-S03-SP\b/);
            const next = page.locator('.ant-pagination-next:not(.ant-pagination-disabled) button');
            for (let i = 0; i < 5 && !await target.isVisible() && await next.isVisible(); i++) {
                await next.click();
            }
            await button(target, /Cấu hình|Xem/).click();
            const step = dialog(page).getByPlaceholder('Tên công đoạn').first();
            if (await step.inputValue() !== 'Công đoạn May Test 03') throw new Error('Chưa thấy công đoạn May Test 03');
        },
    ], { type: 'expect', within: 'dialog', placeholder: 'Tên công đoạn' }),

    'PRD-019': scenario('/planning', 'Đã ghi nhận tiêu hao từ phiếu xuất NPL của lệnh Demo.', [
        orderTab,
        async page => {
            const order = await createOrder(page, { start: true });
            await button(order, /Chi tiết/).click();
            const drawer = dialog(page);
            await tab(drawer, /Tiêu hao NPL/);
            await choose(page, drawer.getByLabel(/Nguồn: Dòng phiếu xuất/), /DEMO-S03-NPL/);
            await drawer.getByLabel('Lượng tiêu hao thực tế').fill('1');
            await button(drawer, /Ghi nhận tiêu hao/).click();
        },
    ], expect('Đã ghi nhận tiêu hao NPL thực tế'), true),

    'PRD-028': scenario('/planning', 'Đã hoàn tất lệnh Demo và nhập thành phẩm vào kho.', [
        orderTab,
        async page => {
            const order = await createOrder(page, { start: true });
            await button(order, /Chi tiết/).click();
            const drawer = dialog(page);
            await button(drawer, 'Bắt đầu công đoạn').click();
            await button(drawer, 'Hoàn thành').click();
            await button(drawer, 'Hoàn thành').waitFor({ state: 'hidden' });
            await button(drawer, /Hoàn tất & Nhập TP/).click();
            await button(dialog(page), /Xác nhận (hoàn tất & )?nhập TP|Xác nhận hoàn tất/).click();
        },
    ], expect(/Đã hoàn tất lệnh DEMO-LSX-.*và nhập/), true),

    'PRD-015': scenario('/planning', 'Chi tiết lệnh vừa tạo hiển thị WorkOrder và công đoạn May Test 03.', [
        orderTab,
        async page => {
            const order = await createOrder(page);
            await button(order, /Chi tiết/).click();
            await dialog(page).getByText(/Công đoạn May Test 03/).first().scrollIntoViewIfNeeded();
        },
    ], expect(/Công đoạn May Test 03/, 'dialog'), true),

    'PRD-023': scenario('/planning', 'Lịch sử QC có kết quả đầu mẫu Đạt của PFO Demo.', [
        openQcPfo, (page, settle) => recordQc(page, settle, false),
    ], expect('QC đầu mẫu · Đạt', 'dialog'), true),

    // Demo không có PFO đang sản xuất nên QC giữa công đoạn bị khoá; chỉ mở form QC và danh sách giai đoạn, không lưu.
    'PRD-024': scenario('/planning', 'Form QC của PFO Demo liệt kê giai đoạn QC giữa công đoạn (không lưu vì PFO chưa vào sản xuất).', [
        openQcPfo,
        async page => {
            const drawer = dialog(page);
            await tab(drawer, /Kiểm tra chất lượng/);
            await drawer.getByLabel('Giai đoạn').locator('xpath=ancestor::div[contains(concat(" ", @class, " "), " ant-select ")][1]').click();
        },
    ], expect(/^QC giữa công đoạn$/)),

    'PRD-033': scenario('/planning', 'Đã huỷ lệnh Demo với tuỳ chọn hoàn NPL chưa dùng về kho.', [
        orderTab,
        async page => {
            const order = await createOrder(page, { start: true });
            await button(order, /Huỷ lệnh/).click();
            await dialog(page).getByLabel('Lý do huỷ lệnh').fill('Thay đổi kế hoạch Demo 01');
            await button(dialog(page), /Xác nhận huỷ lệnh/).click();
        },
    ], expect(/Đã huỷ lệnh sản xuất DEMO-LSX-/), true),
};
