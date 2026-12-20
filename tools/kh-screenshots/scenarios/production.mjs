/**
 * Kịch bản Playwright cho nhóm bài Knowledge Hub Sản xuất (`production.ts`).
 * Chỉ xem và mở hộp thoại, không lưu dữ liệu. Chỉ dùng dữ liệu demo giả.
 */

const soft = async fn => { try { await fn(); } catch { /* bước phụ không bắt buộc */ } };

const tab = name => ({
    type: 'custom',
    fn: async ({ page }) => soft(async () => {
        const t = page.getByRole('tab', { name }).first();
        await t.click({ timeout: 8000 });
        await page.waitForTimeout(500);
    }),
});

const clickButton = (name, { dialog = false } = {}) => ({
    type: 'custom',
    fn: async ({ page }) => soft(async () => {
        await page.getByRole('button', { name }).first().click({ timeout: 8000 });
        if (dialog) await page.getByRole('dialog').last().waitFor({ state: 'visible', timeout: 8000 });
        await page.waitForTimeout(500);
    }),
});

/** Mở dòng bảng khớp `rowName`, bấm nút thứ `index` trong dòng. */
const rowButton = (rowName, index = 0) => ({
    type: 'custom',
    fn: async ({ page }) => soft(async () => {
        const row = page.getByRole('row', { name: rowName }).first();
        await row.waitFor({ state: 'visible', timeout: 8000 });
        await row.getByRole('button').nth(index).click({ timeout: 8000 });
        await page.getByRole('dialog').last().waitFor({ state: 'visible', timeout: 8000 });
        await page.waitForTimeout(500);
    }),
});

const closeOverlay = () => ({
    type: 'custom',
    fn: async ({ page }) => soft(async () => {
        await page.keyboard.press('Escape');
        await page.waitForTimeout(500);
    }),
});

const goto = path => ({ type: 'goto', path });
const step = (id, i, actions, capture = true) => ({
    stepIndex: i,
    file: `${id}-step-0${i}-vi.png`,
    capture,
    actions,
});
const scenario = (route, steps) => ({ route, role: 'Admin', steps });

const PLAN_ORDER = /DEMO-S03-LSX/;
const openPlanOrder = rowButton(PLAN_ORDER, 0);

export default {
    'PRD-032': scenario('/qc', [
        step('PRD-032', 0, [goto('/qc'), tab(/Danh sách Phiếu QC/)]),
        step('PRD-032', 1, [rowButton(/\S/, 0)], false),
    ]),
    'PRD-002': scenario('/planning', [
        step('PRD-002', 0, [goto('/planning'), tab(/Danh sách cần lập KHSX/)]),
        step('PRD-002', 1, [clickButton(/Lập KHSX/, { dialog: true })]),
        step('PRD-002', 2, [closeOverlay(), tab(/Nhu cầu NPL/)]),
    ]),
    'PRD-003': scenario('/products', [
        step('PRD-003', 0, [goto('/products'), tab(/Bán Thành Phẩm/)]),
        step('PRD-003', 1, [tab(/Danh Sách Sản Phẩm/), rowButton(/DEMO-S04-SP/, 3)]),
    ]),
    'PRD-006': scenario('/products', [
        step('PRD-006', 0, [goto('/products')]),
        step('PRD-006', 1, [rowButton(/DEMO-S03-SP/, 3)]),
    ]),
    'PRD-007': scenario('/products', [
        step('PRD-007', 0, [goto('/products')]),
        step('PRD-007', 1, [rowButton(/DEMO-S03-SP/, 3)], false),
    ]),
    'PRD-008': scenario('/products', [
        step('PRD-008', 0, [goto('/products')]),
        step('PRD-008', 1, [rowButton(/DEMO-S03-SP/, 3), tab(/Quy trình|Công đoạn/)]),
    ]),
    'PRD-009': scenario('/processes', [
        step('PRD-009', 0, [goto('/processes')]),
        step('PRD-009', 1, [clickButton(/Thêm Công Đoạn/, { dialog: true })]),
    ]),
    'PRD-014': scenario('/purchasing', [
        step('PRD-014', 0, [goto('/purchasing'), tab(/Tổng Hợp Nhu Cầu GC/)]),
        step('PRD-014', 1, [tab(/Tổng Hợp Nhu Cầu NPL/)]),
    ]),
    'PRD-016': scenario('/planning', [
        step('PRD-016', 0, [goto('/planning'), tab(/Kanban/)]),
        step('PRD-016', 1, [tab(/Lệnh sản xuất/), openPlanOrder]),
    ]),
    'PRD-018': scenario('/inventory', [
        step('PRD-018', 0, [goto('/inventory'), tab(/Phiếu Xuất NPL/)]),
        step('PRD-018', 1, [tab(/Phiếu Xuất kho/)], false),
    ]),
    'PRD-020': scenario('/planning', [
        step('PRD-020', 0, [goto('/planning'), tab(/Nhu cầu GC/)]),
        step('PRD-020', 1, [tab(/Kanban/)]),
    ]),
    'PRD-022': scenario('/purchasing', [
        step('PRD-022', 0, [goto('/purchasing'), tab(/Gia Công/)]),
        step('PRD-022', 1, [goto('/inventory'), tab(/Nhập Kho Chờ Duyệt/)]),
    ]),
    'PRD-026': scenario('/qc', [
        step('PRD-026', 0, [goto('/qc'), tab(/Danh sách Phiếu QC/)]),
        step('PRD-026', 1, [rowButton(/\S/, 0)], false),
    ]),
    'PRD-030': scenario('/production-dashboard', [
        step('PRD-030', 0, [goto('/production-dashboard')]),
        step('PRD-030', 1, [tab(/Chất lượng/)]),
        step('PRD-030', 2, [tab(/Gia công/)], false),
    ]),
    'PRD-031': scenario('/routes', [
        step('PRD-031', 0, [goto('/routes')]),
        step('PRD-031', 1, [{ type: 'scroll', direction: 'down' }]),
    ]),
    'PRD-019': scenario('/planning', [
        step('PRD-019', 0, [goto('/planning'), tab(/Lệnh sản xuất/)]),
        step('PRD-019', 1, [openPlanOrder, tab(/Tiêu hao NPL/)]),
    ]),
    'PRD-028': scenario('/planning', [
        step('PRD-028', 0, [goto('/planning'), tab(/Lệnh sản xuất/)]),
        step('PRD-028', 1, [openPlanOrder], false),
    ]),
    'PRD-015': scenario('/planning', [
        step('PRD-015', 0, [goto('/planning'), clickButton(/Tạo Lệnh SX/, { dialog: true })]),
        step('PRD-015', 1, [closeOverlay(), tab(/Lệnh sản xuất/)]),
        step('PRD-015', 2, [openPlanOrder]),
    ]),
    'PRD-023': scenario('/planning', [
        step('PRD-023', 0, [goto('/planning'), tab(/Lệnh sản xuất/), openPlanOrder], false),
    ]),
    'PRD-024': scenario('/planning', [
        step('PRD-024', 0, [goto('/planning'), tab(/Lệnh sản xuất/), openPlanOrder], false),
    ]),
    'PRD-033': scenario('/planning', [
        step('PRD-033', 0, [goto('/planning'), tab(/Lệnh sản xuất/), openPlanOrder], false),
    ]),
};
