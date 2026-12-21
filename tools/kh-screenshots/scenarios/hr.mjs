/**
 * Kịch bản Playwright cho nhóm bài Knowledge Hub Nhân sự (`hr.ts`).
 * Sidebar và cột "Lương CB" được làm mờ trước mỗi lần chụp.
 */

const ROLE = 'Nhân Sự';
const HR = { type: 'goto', path: '/hr' };

const tabByName = name => ({ type: 'click', role: 'tab', name: new RegExp(name + '$') });

/** Làm mờ sidebar và cột lương trong mọi bảng. Gọi lại sau mỗi lần điều hướng/đổi tab. */
async function maskSensitive(page) {
    await page.evaluate(() => {
        if (!document.getElementById('kh-mask-style')) {
            const style = document.createElement('style');
            style.id = 'kh-mask-style';
            style.textContent = '.ant-layout-sider { filter: blur(7px) !important; }'
                + ' .kh-blur { filter: blur(6px) !important; }';
            document.head.appendChild(style);
        }
        document.querySelectorAll('table').forEach(table => {
            const heads = Array.from(table.querySelectorAll('thead th'));
            const idx = heads.findIndex(th => /^\s*Lương CB\s*$/.test(th.textContent ?? ''));
            if (idx < 0) return;
            table.querySelectorAll('tbody tr').forEach(tr => {
                const cell = tr.children[idx];
                if (cell && !tr.classList.contains('ant-table-measure-row')) cell.classList.add('kh-blur');
            });
        });
    });
}

const custom = fn => ({ type: 'custom', fn: ({ page }) => fn(page) });
const mask = custom(maskSensitive);
const step = (index, id, ...actions) => ({
    stepIndex: index,
    file: `${id}-step-${String(index + 1).padStart(2, '0')}-vi.png`,
    actions: actions.at(-1).type === 'expect'
        ? [...actions.slice(0, -1), mask, actions.at(-1)]
        : [...actions, mask],
});
const expect = text => ({ type: 'expect', text, exact: true });
const button = (name, within) => ({ type: 'click', role: 'button', name, within });
const fill = (label, value) => ({ type: 'fill', within: 'dialog', label, exact: true, value });
const select = (label, option) => custom(async page => {
    const field = page.getByRole('dialog').last().getByLabel(label, { exact: true });
    await field.click({ force: true });
    await page.locator('.rc-virtual-list-holder:visible').first().evaluate(el => { el.scrollTop = el.scrollHeight; }).catch(() => {});
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: option }).first().click();
});
// Các Modal dùng onOk mặc định của Ant Design, nhãn phụ thuộc ngôn ngữ.
const submit = custom(page => page.getByRole('dialog').last().locator('.ant-modal-footer button.ant-btn-primary').click());
const picker = (label, value) => custom(async page => {
    const input = page.getByRole('dialog').last().getByLabel(label, { exact: true });
    await input.click();
    await input.fill(value);
    await input.press('Enter');
});

function demoDate(offset) {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    return date.toLocaleDateString('en-GB');
}
const attendanceDate = demoDate(-2);
const leaveDate = demoDate(8 - new Date().getDay());
const attendance = [HR, tabByName('Chấm công'), custom(page => page.locator('.ant-list-item-meta-title').filter({ hasText: /^Nhân viên Test 01$/ }).click())];
const list = custom(page => page.locator('.ant-radio-button-wrapper:visible').filter({
    has: page.locator('.anticon-unordered-list'),
}).click());
const leave = [HR, tabByName('Nghỉ phép')];
const payroll = [HR, tabByName('Lương')];
const findPayslip = [...payroll,
    { type: 'fill', placeholder: 'Tìm tên nhân viên...', value: 'Nhân viên Test 01' },
    { type: 'wait', role: 'row', name: /Nhân viên Test 01/ },
];
const candidates = [HR, tabByName('Tuyển Dụng'), { type: 'click', role: 'tab', name: /Ứng Viên/ }];
const leaveReason = 'DEMO-KH Nghỉ phép Test';

export default {
    'HR-001': {
        route: '/hr', role: ROLE, allowSameOriginWrite: true,
        result: 'Hệ thống xác nhận đã thêm hồ sơ Nhân viên Test 09.',
        steps: [
            step(0, 'HR-001', HR, button(/Thêm nhân viên/)),
            step(1, 'HR-001', fill('Họ và tên', 'Nhân viên Test 09'),
                fill('Phòng ban', 'Vận hành Test'), fill('Chức vụ', 'Nhân viên Test'),
                submit, expect('Đã thêm nhân viên')),
        ],
    },
    'HR-006': {
        route: '/hr', role: ROLE, allowSameOriginWrite: true,
        result: 'Ca Test 01 được tạo với lịch làm việc 5 ngày mỗi tuần.',
        steps: [
            step(0, 'HR-006', HR, tabByName('Ca'), button(/Thêm ca làm việc/)),
            step(1, 'HR-006', fill('Tên ca', 'Ca Test 01'), fill('Mã ca', 'CA-TEST-01'),
                fill('Giờ bắt đầu', '08:00'), fill('Giờ kết thúc', '17:00'),
                select('Số ngày làm/tuần', /5 ngày/)),
            step(2, 'HR-006', submit, expect('Đã tạo ca làm việc')),
        ],
    },
    'HR-007': {
        route: '/hr', role: ROLE, allowSameOriginWrite: true,
        result: 'Đã ghi nhận giờ vào và giờ ra cho Nhân viên Test 01.',
        steps: [
            step(0, 'HR-007', ...attendance, button(/CHECK IN/), { type: 'wait', text: 'Check-in thành công!' }),
            step(1, 'HR-007', button(/CHECK OUT/), expect('Check-out thành công!')),
        ],
    },
    'HR-008': {
        route: '/hr', role: ROLE, allowSameOriginWrite: true,
        result: 'Đã bổ sung một ngày công từ 08:00 đến 17:00 cho Nhân viên Test 01.',
        steps: [
            step(0, 'HR-008', ...attendance, list),
            step(1, 'HR-008', button(/Tạo thủ công/), picker('Ngày', attendanceDate),
                picker('Giờ vào', '08:00'), picker('Giờ ra', '17:00'), submit, expect('Đã tạo bản ghi chấm công')),
        ],
    },
    'HR-009': {
        route: '/hr', role: ROLE, allowSameOriginWrite: true,
        result: 'Đã sửa giờ ra thành 17:30 trên bản ghi chấm công của HR-008.',
        steps: [
            step(0, 'HR-009', ...attendance, list),
            step(1, 'HR-009', { type: 'click', within: { rowText: attendanceDate }, role: 'img', name: 'edit' },
                picker('Giờ ra', '17:30'), submit, expect('Đã cập nhật')),
        ],
    },
    'HR-010': {
        route: '/hr', role: ROLE, allowSameOriginWrite: true,
        result: 'Đã tạo đơn nghỉ phép một ngày cho Nhân viên Test 02.',
        steps: [
            step(0, 'HR-010', ...leave, button(/Đăng ký nghỉ phép/), select('Nhân viên', /Nhân viên Test 02/)),
            step(1, 'HR-010', picker('Từ ngày', leaveDate), picker('Đến ngày', leaveDate),
                fill('Lý do', leaveReason), submit, expect('Đã tạo đơn nghỉ phép')),
        ],
    },
    'HR-011': {
        route: '/hr', role: ROLE, allowSameOriginWrite: true,
        result: 'Đơn thử nghiệm của Nhân viên Test 02 chuyển sang Đã duyệt.',
        steps: [
            step(0, 'HR-011', ...leave),
            step(1, 'HR-011', button(/Duyệt/, { rowText: /Nhân viên Test 02.*DEMO-KH Nghỉ phép Test.*Chờ duyệt/ }),
                { type: 'expect', within: { rowText: leaveReason }, text: 'Đã duyệt', exact: true }),
        ],
    },
    'HR-012': {
        route: '/hr', role: ROLE,
        result: 'Thẻ Còn lại hiển thị số dư phép năm của Nhân viên Test 01.',
        steps: [
            step(0, 'HR-012', ...leave, custom(page => page.locator('.ant-select')
                .filter({ hasText: 'Chọn nhân viên xem số dư phép...' }).click())),
            step(1, 'HR-012', custom(page => page.locator('.ant-select-dropdown:visible .ant-select-item-option')
                .filter({ hasText: 'Nhân viên Test 01' }).first().click()), expect('Còn lại')),
        ],
    },
    'HR-016': {
        route: '/hr', role: ROLE, allowSameOriginWrite: true,
        result: 'Đã tạo phiếu lương tháng hiện tại cho Nhân viên Test 03 sau khi tính công.',
        steps: [
            step(0, 'HR-016', ...payroll, button(/Tạo phiếu lương/),
                fill('Năm', String(new Date().getFullYear())),
                select('Tháng', new RegExp('^Tháng ' + (new Date().getMonth() + 1) + '$')),
                select('Nhân viên', /Nhân viên Test 03/)),
            step(1, 'HR-016', { type: 'wait', within: 'dialog', text: /Nguồn số công/ }),
            step(2, 'HR-016', submit, expect('Đã tạo phiếu lương')),
        ],
    },
    'HR-017': {
        route: '/hr', role: ROLE,
        result: 'Kết quả lọc hiển thị phiếu của Nhân viên Test 01 và nút Xem.',
        steps: [
            step(0, 'HR-017', ...findPayslip),
            step(1, 'HR-017', { type: 'hover', role: 'button', name: 'Xem', within: { rowText: 'Nhân viên Test 01' } },
                { type: 'expect', role: 'row', name: /Nhân viên Test 01.*Xem/ }),
        ],
    },
    'HR-019': {
        route: '/hr', role: ROLE,
        result: 'Bảng thanh toán lương của Nhân viên Test 01 hiển thị trong cửa sổ chi tiết.',
        steps: [
            step(0, 'HR-019', ...findPayslip),
            step(1, 'HR-019', button('Xem', { rowText: 'Nhân viên Test 01' }),
                { type: 'expect', within: 'dialog', text: 'BẢNG THANH TOÁN LƯƠNG' }),
        ],
    },
    'HR-020': {
        route: '/hr', role: ROLE, allowSameOriginWrite: true,
        result: 'Tin Vị trí Test 01 được lưu ở trạng thái nháp, tắt hiển thị trên website.',
        steps: [
            step(0, 'HR-020', HR, tabByName('Tuyển Dụng'), button(/Tạo JD Mới/)),
            step(1, 'HR-020', fill('Tiêu đề JD', 'Vị trí Test 01'), fill('Đường dẫn (Slug)', 'vi-tri-test-01'),
                { type: 'wait', within: 'dialog', text: 'Nháp (Chưa công bố)' },
                custom(async page => {
                    const dialog = page.getByRole('dialog').last();
                    const toggle = dialog.locator('#show_on_website');
                    if (await toggle.isChecked()) await toggle.click();
                    await dialog.locator('.ck-editor__editable[contenteditable=true]').first().pressSequentially('Hỗ trợ nhập dữ liệu Demo 01.');
                }),
                button(/Lưu thông tin/, 'dialog'), expect('Tạo thành công')),
        ],
    },
    'HR-021': {
        route: '/hr', role: ROLE,
        result: 'Danh sách ứng viên hiển thị các cột Vị trí, Trạng thái và Nguồn.',
        steps: [
            step(0, 'HR-021', ...candidates, { type: 'wait', role: 'columnheader', name: 'Vị trí' },
                { type: 'expect', role: 'columnheader', name: 'Nguồn' }),
        ],
    },
    'HR-023': {
        route: '/hr', role: ROLE, allowSameOriginWrite: true,
        result: 'Đợt đánh giá mới đã lưu và hiện xác nhận giao bài cho tất cả nhân sự.',
        steps: [
            step(0, 'HR-023', HR, tabByName('Đánh giá 360'), { type: 'click', role: 'tab', name: /Đợt đánh giá 360/ },
                button(/Tạo đợt đánh giá/), fill('Tên đợt đánh giá', 'Đợt đánh giá Test 01'), fill('Số câu Kỹ năng', '1')),
            step(1, 'HR-023', submit, { type: 'wait', text: 'Đã tạo đợt đánh giá' },
                button(/Publish/, { rowText: 'Đợt đánh giá Test 01' }),
                expect('Publish đợt này và tự động giao cho tất cả nhân sự?')),
        ],
    },
    'HR-026': {
        route: '/hr', role: ROLE,
        result: 'Hiển thị cột Điểm chính thức để kiểm tra kết quả đánh giá ứng viên.',
        steps: [
            { stepIndex: 0, capture: false, actions: [...candidates, mask,
                { type: 'expect', role: 'columnheader', name: 'Điểm chính thức' }] },
        ],
    },
};
