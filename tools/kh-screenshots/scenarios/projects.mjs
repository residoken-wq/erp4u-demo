/**
 * Kịch bản Playwright cho nhóm bài Knowledge Hub Quản lý Dự án (`projects.ts`).
 * Chỉ dùng dữ liệu giả; mọi dự án/công việc tạo thêm đều là bản ghi Test.
 */
import {
    addProjectTask, blurSidebarSetup, confirmDialog, createProject, openProject, openTaskEdit, pickDropdownOption,
} from '../scenario-helpers.mjs';

const ROLE = 'Admin';
const stamp = String(Date.now()).slice(-5);
const step = (id, i, actions) => ({ stepIndex: i, file: `${id}-step-${String(i + 1).padStart(2, '0')}-vi.png`, actions });
const stepWebp = (id, i, actions) => ({ ...step(id, i, actions), file: `${id}-step-${String(i + 1).padStart(2, '0')}-vi.webp` });
const custom = fn => ({ type: 'custom', fn });
const BASE_PROJECT = 'Dự án Test S10';

export default {
    'PJT-001': {
        route: '/projects', role: ROLE, setup: [blurSidebarSetup],
        steps: [
            step('PJT-001', 0, [
                { type: 'goto', path: '/projects' },
                { type: 'click', role: 'button', name: 'New Project' },
                { type: 'wait', role: 'dialog' },
            ]),
            step('PJT-001', 1, [custom(async ({ page }) => {
                await page.getByRole('dialog').last().getByRole('textbox').first().fill('Dự án Test 01');
            })]),
            stepWebp('PJT-001', 2, [custom(async ({ page }) => {
                await confirmDialog(page);
                await page.getByText('Project created').first().waitFor({ state: 'visible', timeout: 4000 }).catch(() => {});
                await page.waitForTimeout(500);
            })]),
        ],
    },

    'PJT-002': {
        route: '/projects', role: ROLE, setup: [blurSidebarSetup],
        steps: [
            step('PJT-002', 0, [
                { type: 'goto', path: '/projects' },
                custom(async ({ page }) => { await openProject(page, BASE_PROJECT); }),
                { type: 'click', role: 'button', name: 'Manage Members' },
                { type: 'wait', role: 'dialog' },
            ]),
            step('PJT-002', 1, [custom(async ({ page }) => {
                const dialog = page.getByRole('dialog').last();
                await dialog.getByRole('combobox').first().click();
                await page.waitForTimeout(400);
                await pickDropdownOption(page, null);
                await dialog.getByText('Select Members').click();
                await page.waitForTimeout(400);
            })]),
            { ...step('PJT-002', 2, [custom(async ({ page }) => {
                await page.getByRole('dialog').last().getByRole('button', { name: 'OK' }).click();
                await page.getByText('Members updated').first().waitFor({ state: 'visible', timeout: 4000 }).catch(() => {});
                await page.waitForTimeout(800);
            })]), capture: false },
        ],
    },

    'PJT-003': {
        route: '/projects', role: ROLE, setup: [blurSidebarSetup],
        steps: [
            stepWebp('PJT-003', 0, [{ type: 'goto', path: '/projects' }, { type: 'wait', text: BASE_PROJECT }]),
            step('PJT-003', 1, [custom(async ({ page }) => { await openProject(page, BASE_PROJECT); })]),
        ],
    },

    'PJT-004': {
        route: '/projects', role: ROLE, setup: [blurSidebarSetup],
        steps: [
            step('PJT-004', 0, [
                { type: 'goto', path: '/projects' },
                custom(async ({ page }) => { await openProject(page, BASE_PROJECT); }),
                { type: 'click', role: 'tab', name: /Milestones/ },
                { type: 'click', role: 'button', name: 'Add Milestone' },
                { type: 'wait', role: 'dialog' },
            ]),
            step('PJT-004', 1, [custom(async ({ page }) => {
                await page.getByRole('dialog').last().getByRole('textbox').first().fill(`Mốc Test ${stamp}`);
                await confirmDialog(page);
                await page.getByText('Milestone created').first().waitFor({ state: 'visible', timeout: 4000 }).catch(() => {});
                await page.waitForTimeout(600);
            })]),
        ],
    },

    'PJT-006': {
        route: '/projects', role: ROLE, setup: [blurSidebarSetup],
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
            step('PJT-006', 1, [custom(async ({ page }) => {
                const dialog = page.getByRole('dialog').last();
                await dialog.getByRole('combobox').nth(1).click();
                await page.waitForTimeout(400);
                await pickDropdownOption(page, null);
                await page.waitForTimeout(300);
                await confirmDialog(page);
                await page.waitForTimeout(900);
            })]),
        ],
    },

    'PJT-007': {
        route: '/workspace', role: ROLE, setup: [blurSidebarSetup],
        steps: [
            step('PJT-007', 0, [
                { type: 'goto', path: '/workspace' },
                { type: 'click', role: 'button', name: 'Thêm Công Việc' },
                { type: 'wait', role: 'dialog' },
                custom(async ({ page }) => {
                    await page.getByRole('dialog').last().getByRole('textbox').first().fill('Công việc Test 01');
                }),
            ]),
            step('PJT-007', 1, [custom(async ({ page }) => {
                const dialog = page.getByRole('dialog').last();
                await dialog.getByText('Trung bình').first().click();
                await page.waitForTimeout(300);
                await pickDropdownOption(page, /Cao/);
                await page.waitForTimeout(300);
                await confirmDialog(page);
                await page.waitForTimeout(900);
            })]),
        ],
    },

    'PJT-008': {
        route: '/projects', role: ROLE, setup: [blurSidebarSetup],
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
            step('PJT-008', 1, [custom(async ({ page }) => {
                const dialog = page.getByRole('dialog').last();
                await dialog.getByText('To Do').first().click();
                await page.waitForTimeout(300);
                await pickDropdownOption(page, /Done/);
                await page.waitForTimeout(300);
                await confirmDialog(page);
                await page.waitForTimeout(900);
            })]),
        ],
    },

    'PJT-011': {
        route: '/projects', role: ROLE, setup: [blurSidebarSetup],
        steps: [
            stepWebp('PJT-011', 0, [{ type: 'goto', path: '/projects' }, { type: 'wait', text: /Progress/ }]),
            step('PJT-011', 1, [
                custom(async ({ page }) => { await openProject(page, BASE_PROJECT); }),
                { type: 'click', role: 'tab', name: /Timeline/ },
                { type: 'wait', ms: 800 },
            ]),
        ],
    },

    'PJT-012': {
        route: '/projects', role: ROLE, setup: [blurSidebarSetup],
        steps: [
            step('PJT-012', 0, [
                { type: 'goto', path: '/projects' },
                custom(async ({ page }) => {
                    await createProject(page, `Dự án Test 12-${stamp}`);
                    await openProject(page, `Dự án Test 12-${stamp}`);
                    await page.getByRole('tab', { name: /Tasks/ }).click();
                    await page.waitForTimeout(600);
                }),
            ]),
            stepWebp('PJT-012', 1, [custom(async ({ page }) => {
                await page.getByRole('button', { name: /Back to Projects/ }).click();
                await page.waitForTimeout(800);
                // Chuyển sang chế độ bảng nếu có, sau đó mở menu ba chấm của dự án.
                const tableToggle = page.locator('.anticon-table, .anticon-unordered-list, .anticon-bars').first();
                if (await tableToggle.isVisible().catch(() => false)) await tableToggle.click();
                await page.waitForTimeout(500);
                const row = page.getByRole('row', { name: new RegExp(`Test 12-${stamp}`) }).first();
                const scope = (await row.isVisible().catch(() => false)) ? row : page.locator('body');
                await scope.locator('.anticon-ellipsis').first().click();
                await page.getByText('Edit Project').first().click();
                await page.getByRole('dialog').last().waitFor({ state: 'visible' });
                const dialog = page.getByRole('dialog').last();
                await dialog.getByText('Planning').first().click();
                await page.waitForTimeout(300);
                await pickDropdownOption(page, /Completed/);
                await page.waitForTimeout(400);
            })]),
            { ...step('PJT-012', 2, [custom(async ({ page }) => {
                await confirmDialog(page);
                await page.getByText('Project updated').first().waitFor({ state: 'visible', timeout: 4000 }).catch(() => {});
                await page.waitForTimeout(700);
            })]), capture: false },
        ],
    },
};
