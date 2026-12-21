/**
 * Kịch bản Playwright cho nhóm bài Knowledge Hub Quản lý Dự án (`projects.ts`).
 * Chỉ dùng dữ liệu giả; mọi dự án/công việc tạo thêm đều là bản ghi Test.
 */
import {
    blurSidebarSetup, confirmDialog,
} from '../scenario-helpers.mjs';

const ROLE = 'Admin';
const stamp = String(Date.now()).slice(-7);
const step = (id, i, actions) => ({ stepIndex: i, file: `${id}-step-${String(i + 1).padStart(2, '0')}-vi.png`, actions });
const stepWebp = (id, i, actions) => ({ ...step(id, i, actions), file: `${id}-step-${String(i + 1).padStart(2, '0')}-vi.webp` });
const custom = fn => ({ type: 'custom', fn });
const button = name => ({ type: 'click', role: 'button', name });
const tab = name => ({ type: 'click', role: 'tab', name });
const fill = (label, value) => ({ type: 'fill', within: 'dialog', label, value });
const save = { ...button(/^Lưu$/), within: 'dialog' };
const wait = text => ({ type: 'wait', text, exact: true });
const taskTab = tab(/^Công việc \(/);
const task = 'Công việc Test 01';

function video(id, result, actions, expect, write = true, route = '/projects') {
    return {
        route, role: 'Admin', setup: [blurSidebarSetup], maxVideoSeconds: 30,
        result, allowSameOriginWrite: write,
        steps: [{
            stepIndex: 0, file: `${id}-step-01-vi.png`,
            actions: [{ type: 'goto', path: route }, ...actions, { type: 'expect', ...expect }],
        }],
    };
}

const titleFor = id => `Dự án Test ${id}-${stamp}`;
const create = id => [
    button(/Tạo dự án/), fill('Tên dự án', titleFor(id)), save,
    { type: 'fill', placeholder: 'Tìm dự án...', value: titleFor(id) },
    wait(titleFor(id)),
];
const openNew = id => [...create(id), { type: 'click', text: titleFor(id), exact: true }];
// Chỉ mở thẻ dự án có nhãn dữ liệu mẫu.
const BASE_PROJECT = /^(DEMO-S\d+|Dự án (Test|Demo)\b)/i;
const addTask = [
    taskTab, button(/Thêm công việc/), fill('Tên công việc', task), save,
    { type: 'wait', role: 'row', name: /Công việc Test 01/ },
];

export function timerVideo() {
    return video('COR-027', 'Bộ đếm dừng và thời gian làm việc được ghi vào nhật ký.', [
        ...openNew('COR-027'), ...addTask,
        { ...button(/Bắt đầu làm/), within: { rowText: /Công việc Test 01/ } },
        { ...button(/Dừng/), within: { rowText: /Công việc Test 01/ } },
        { type: 'fill', within: 'dialog', placeholder: /Ví dụ: Đã sửa lỗi/, value: 'Kiểm tra Demo 01' }, save,
    ], { text: 'Đã dừng và ghi lại thời gian làm việc' });
}

async function pickDropdownOption(page, pattern) {
    const options = page.locator('.ant-select-dropdown:visible .ant-select-item-option:not(.ant-select-item-option-disabled)');
    await (pattern ? options.filter({ hasText: pattern }) : options).first().click();
}

async function openProject(page, name) {
    await page.getByRole('heading', { name, exact: typeof name === 'string' }).first().click();
}

async function createProject(page, title) {
    await page.getByRole('button', { name: /Tạo dự án/ }).click();
    await page.getByRole('dialog').getByLabel('Tên dự án').fill(title);
    await confirmDialog(page);
    await page.getByRole('heading', { name: title, exact: true }).waitFor();
}

async function addProjectTask(page, title) {
    await page.getByRole('tab', { name: /^Công việc \(/ }).click();
    await page.getByRole('button', { name: /Thêm công việc/ }).click();
    await page.getByRole('dialog').getByLabel('Tên công việc').fill(title);
    await confirmDialog(page);
}

async function openTaskEdit(page, title) {
    await page.getByRole('row', { name: new RegExp(title) }).getByRole('button', { name: /^edit$/i }).click();
    await page.getByRole('dialog').getByLabel('Tên công việc').waitFor();
}

export default {
    'PJT-001': {
        route: '/projects', role: ROLE, setup: [blurSidebarSetup],
        result: 'Dự án mới xuất hiện trong danh sách.',
        allowSameOriginWrite: true,
        steps: [
            step('PJT-001', 0, [
                { type: 'goto', path: '/projects' },
                { type: 'click', role: 'button', name: 'Tạo dự án' },
                { type: 'wait', role: 'dialog' },
            ]),
            step('PJT-001', 1, [
                custom(async ({ page }) => {
                    await page.getByRole('dialog').last().getByRole('textbox').first().fill(titleFor('PJT-001'));
                }),
            ]),
            stepWebp('PJT-001', 2, [
                custom(async ({ page }) => {
                    await confirmDialog(page);
                }),
                { type: 'expect', role: 'heading', name: titleFor('PJT-001'), exact: true },
            ]),
        ],
    },

    'PJT-002': {
        route: '/projects', role: ROLE, setup: [blurSidebarSetup],
        result: 'Trở về tổng quan thành viên mà không lưu thay đổi.',
        steps: [
            step('PJT-002', 0, [
                { type: 'goto', path: '/projects' },
                custom(async ({ page }) => { await openProject(page, BASE_PROJECT); }),
                { type: 'click', role: 'button', name: 'Quản lý thành viên' },
                { type: 'wait', role: 'dialog' },
            ]),
            step('PJT-002', 1, [
                custom(async ({ page }) => {
                    const dialog = page.getByRole('dialog').last();
                    await dialog.getByLabel('Chọn thành viên').click();
                    await pickDropdownOption(page, null);
                    await page.keyboard.press('Escape');
                }),
            ]),
            { ...step('PJT-002', 2, [
                custom(async ({ page }) => {
                    // Xem lựa chọn, không lưu thay đổi quyền truy cập.
                    await page.getByRole('dialog').getByRole('button', { name: 'Huỷ' }).click();
                }),
                { type: 'expect', text: 'Thành viên', exact: true },
            ]), capture: false },
        ],
    },

    'PJT-003': {
        route: '/projects', role: ROLE, setup: [blurSidebarSetup],
        result: 'Xem được thành viên của dự án mẫu.',
        steps: [
            stepWebp('PJT-003', 0, [{ type: 'goto', path: '/projects' }, { type: 'wait', text: BASE_PROJECT }]),
            step('PJT-003', 1, [
                custom(async ({ page }) => { await openProject(page, BASE_PROJECT); }),
                { type: 'expect', text: 'Thành viên', exact: true },
            ]),
        ],
    },

    'PJT-004': {
        route: '/projects', role: ROLE, setup: [blurSidebarSetup],
        result: 'Mốc vừa lưu xuất hiện trong bảng.',
        allowSameOriginWrite: true,
        steps: [
            step('PJT-004', 0, [
                { type: 'goto', path: '/projects' },
                custom(async ({ page }) => { await openProject(page, BASE_PROJECT); }),
                { type: 'click', role: 'tab', name: /^Mốc \(/ },
                { type: 'click', role: 'button', name: 'Thêm mốc' },
                { type: 'wait', role: 'dialog' },
            ]),
            step('PJT-004', 1, [
                custom(async ({ page }) => {
                    await page.getByRole('dialog').last().getByRole('textbox').first().fill(`Mốc Test ${stamp}`);
                    await confirmDialog(page);
                }),
                { type: 'expect', role: 'row', name: new RegExp('Mốc Test ' + stamp) },
            ]),
        ],
    },

    'PJT-006': {
        route: '/projects', role: ROLE, setup: [blurSidebarSetup],
        result: 'Lưu người phụ trách công việc.',
        allowSameOriginWrite: true,
        steps: [
            step('PJT-006', 0, [
                { type: 'goto', path: '/projects' },
                custom(async ({ page }) => {
                    await createProject(page, `Dự án Test 06-${stamp}`);
                    await openProject(page, `Dự án Test 06-${stamp}`);
                    await addProjectTask(page, 'Công việc Test 01');
                    await openTaskEdit(page, 'Công việc Test 01');
                }),
            ]),
            step('PJT-006', 1, [
                custom(async ({ page }) => {
                    const dialog = page.getByRole('dialog').last();
                    await dialog.getByLabel('Người phụ trách').click();
                    await pickDropdownOption(page, null);
                    await confirmDialog(page);
                }),
                { type: 'expect', text: 'Đã cập nhật công việc' },
            ]),
        ],
    },

    'PJT-007': {
        route: '/workspace', role: ROLE, setup: [blurSidebarSetup],
        result: 'Tạo công việc có mức ưu tiên Cao.',
        allowSameOriginWrite: true,
        steps: [
            step('PJT-007', 0, [
                { type: 'goto', path: '/workspace' },
                { type: 'click', role: 'button', name: 'Thêm Công Việc' },
                { type: 'wait', role: 'dialog' },
                custom(async ({ page }) => {
                    await page.getByRole('dialog').last().getByRole('textbox').first().fill('Công việc Test 01');
                }),
            ]),
            step('PJT-007', 1, [
                custom(async ({ page }) => {
                    const dialog = page.getByRole('dialog').last();
                    await dialog.getByText('Trung bình').first().click();
                    await pickDropdownOption(page, /^Cao$/);
                    await dialog.locator('.ant-modal-footer button.ant-btn-primary').click();
                }),
                { type: 'expect', text: 'Tạo công việc thành công' },
            ]),
        ],
    },

    'PJT-008': {
        route: '/projects', role: ROLE, setup: [blurSidebarSetup],
        result: 'Công việc thử chuyển sang Hoàn thành.',
        allowSameOriginWrite: true,
        steps: [
            step('PJT-008', 0, [
                { type: 'goto', path: '/projects' },
                custom(async ({ page }) => {
                    await createProject(page, `Dự án Test 08-${stamp}`);
                    await openProject(page, `Dự án Test 08-${stamp}`);
                    await addProjectTask(page, 'Công việc Test 01');
                    await openTaskEdit(page, 'Công việc Test 01');
                }),
            ]),
            step('PJT-008', 1, [
                custom(async ({ page }) => {
                    const dialog = page.getByRole('dialog').last();
                    await dialog.getByText('Cần làm').first().click();
                    await pickDropdownOption(page, /^Hoàn thành$/);
                    await confirmDialog(page);
                }),
                { type: 'expect', within: { rowText: /Công việc Test 01/ }, text: 'Hoàn thành' },
            ]),
        ],
    },

    'PJT-011': {
        route: '/projects', role: ROLE, setup: [blurSidebarSetup],
        result: 'Mở lịch tiến độ của dự án mẫu.',
        steps: [
            stepWebp('PJT-011', 0, [{ type: 'goto', path: '/projects' }, { type: 'wait', text: /^Tiến độ$/ }]),
            step('PJT-011', 1, [
                custom(async ({ page }) => {
                    const cards = page.locator('.project-card').filter({
                        has: page.getByRole('heading', { name: BASE_PROJECT }),
                    });
                    const active = cards.filter({ hasText: /[1-9]\d*%/ });
                    const withTasks = cards.filter({ hasText: /Test (06|08|COR-027)-/ });
                    const candidates = await active.count() ? active : await withTasks.count() ? withTasks : cards;
                    await candidates.first().click();
                }),
                { type: 'click', role: 'tab', name: /Tiến độ \(Gantt\)/ },
                custom(async ({ page }) => { await page.getByRole('tabpanel', { name: /Tiến độ/ }).locator('svg text').first().waitFor(); }),
                { type: 'expect', role: 'tabpanel', name: /Tiến độ \(Gantt\)/ },
            ]),
        ],
    },

    'PJT-012': {
        route: '/projects', role: ROLE, setup: [blurSidebarSetup],
        result: 'Dự án thử hiển thị trạng thái Hoàn thành.',
        allowSameOriginWrite: true,
        steps: [
            step('PJT-012', 0, [
                { type: 'goto', path: '/projects' },
                custom(async ({ page }) => {
                    await createProject(page, `Dự án Test 12-${stamp}`);
                    await openProject(page, `Dự án Test 12-${stamp}`);
                    await page.getByRole('tab', { name: /^Công việc \(/ }).click();
                }),
            ]),
            stepWebp('PJT-012', 1, [
                custom(async ({ page }) => {
                    await page.getByRole('button', { name: /Quay lại danh sách dự án/ }).click();
                    // Chuyển sang chế độ bảng nếu có, sau đó mở menu ba chấm của dự án.
                    await page.getByPlaceholder('Tìm dự án...').fill(`Dự án Test 12-${stamp}`);
                    await page.locator('label').filter({ has: page.locator('input[value="list"]') }).click();
                    const row = page.getByRole('row', { name: new RegExp(`Test 12-${stamp}`) });
                    await row.getByRole('button', { name: /ellipsis/i }).click();
                    await page.getByText('Chỉnh sửa dự án').first().click();
                    await page.getByRole('dialog').last().waitFor({ state: 'visible' });
                    const dialog = page.getByRole('dialog').last();
                    await dialog.getByText('Lập kế hoạch').first().click();
                    await pickDropdownOption(page, /^Hoàn thành$/);
                }),
            ]),
            { ...step('PJT-012', 2, [
                custom(async ({ page }) => {
                    await confirmDialog(page);
                }),
                { type: 'expect', within: { rowText: new RegExp('Test 12-' + stamp) }, text: 'Hoàn thành' },
            ]), capture: false },
        ],
    },
};
