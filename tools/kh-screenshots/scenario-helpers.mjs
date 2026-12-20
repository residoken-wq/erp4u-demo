/**
 * Hàm dùng chung cho các kịch bản nhóm Bắt đầu / Vai trò.
 * (Đặt ngoài thư mục scenarios/ vì capture nạp mọi .mjs trong đó như một map kịch bản.)
 */

/** Làm mờ thanh bên (sidebar) để không lộ cấu hình menu riêng của tenant. */
export async function blurSidebar({ page }) {
    await page.addStyleTag({ content: '.ant-layout-sider { filter: blur(6px) !important; }' });
}

/** Điều hướng rồi làm mờ sidebar (style tag mất sau mỗi lần tải lại trang). */
export const gotoBlur = path => [
    { type: 'goto', path },
    { type: 'custom', fn: blurSidebar },
];

/** Helper dùng chung cho kịch bản Knowledge Hub (nhóm projects, marketing). */

/** Làm mờ sidebar ở mọi trang tải sau đó (đặt style inline, tránh bị CSP chặn thẻ style). */
export const blurSidebarSetup = {
    type: 'custom',
    fn: async ({ page }) => {
        // Với ảnh webp, capture mở thêm trang mã hoá; đưa trang chính lên trước để không bị coi là ẩn.
        await page.bringToFront();
        await page.addInitScript(() => {
            setInterval(() => {
                const el = document.querySelector('.ant-layout-sider');
                if (el && el.style.filter !== 'blur(6px)') el.style.filter = 'blur(6px)';
            }, 100);
        });
    },
};

export async function pickDropdownOption(page, pattern) {
    const dropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last();
    await dropdown.waitFor({ state: 'visible' });
    const items = dropdown.locator('.ant-select-item-option');
    const item = pattern ? items.filter({ hasText: pattern }).first() : items.first();
    if (await item.isVisible().catch(() => false)) await item.click();
    else await items.first().click();
}

export async function confirmDialog(page) {
    const dialog = page.getByRole('dialog').last();
    await dialog.getByRole('button', { name: /^(OK|Lưu)$/ }).click();
}

export async function createProject(page, title) {
    await page.getByRole('button', { name: 'New Project' }).click();
    const dialog = page.getByRole('dialog').last();
    await dialog.waitFor({ state: 'visible' });
    await dialog.getByRole('textbox').first().fill(title);
    await confirmDialog(page);
    await page.getByText('Project created').first().waitFor({ state: 'visible', timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(600);
}

export async function openProject(page, title) {
    await page.getByText(title).first().click();
    await page.getByRole('tab', { name: /Tasks/ }).waitFor({ state: 'visible' });
    await page.waitForTimeout(400);
}

export async function addProjectTask(page, title) {
    await page.getByRole('tab', { name: /Tasks/ }).click();
    await page.getByRole('button', { name: 'Add Project Task' }).click();
    const dialog = page.getByRole('dialog').last();
    await dialog.waitFor({ state: 'visible' });
    await dialog.getByRole('textbox').first().fill(title);
    await confirmDialog(page);
    await page.getByRole('row', { name: new RegExp(title) }).first().waitFor({ state: 'visible' });
    await page.waitForTimeout(400);
}

export async function openTaskEdit(page, title) {
    await page.getByRole('tab', { name: /Tasks/ }).click();
    const row = page.getByRole('row', { name: new RegExp(title) }).first();
    await row.waitFor({ state: 'visible' });
    await row.locator('.anticon-edit').click();
    await page.getByRole('dialog').last().waitFor({ state: 'visible' });
    await page.waitForTimeout(300);
}
