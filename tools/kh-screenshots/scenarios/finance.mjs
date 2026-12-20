/**
 * Kịch bản Playwright cho nhóm bài Knowledge Hub Tài chính (`finance.ts`).
 * Chỉ dùng dữ liệu giả của tenant demo; các thao tác gửi ra ngoài / xóa dừng ở hộp xác nhận.
 * Sidebar được làm mờ bằng CSS trước khi chụp.
 */

const ORDER_CODE = /SO-2026-002/i;

async function blurSidebar({ page }) {
    await page.addInitScript(() => {
        const add = () => {
            if (document.getElementById('kh-blur')) return;
            const style = document.createElement('style');
            style.id = 'kh-blur';
            style.textContent = '.ant-layout-sider, .ant-layout-sider * { filter: blur(5px) !important; }';
            document.head?.appendChild(style);
        };
        document.addEventListener('DOMContentLoaded', add);
        add();
    });
}

const setup = [{ type: 'custom', fn: blurSidebar }];

async function gotoFinanceTab(page, key) {
    await page.goto(`https://erp4u-demo.conix.cloud/finance?tab=${key}`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('tab', { selected: true }).first().waitFor({ state: 'visible' });
    await page.waitForTimeout(1800);
}

async function openOrderPayments(page, code = ORDER_CODE) {
    await page.goto(new URL('/orders', 'https://erp4u-demo.conix.cloud').href, { waitUntil: 'domcontentloaded' });
    const row = page.getByRole('row', { name: code }).first();
    await row.waitFor({ state: 'visible' });
    await row.getByRole('button').first().click();
    await page.getByRole('dialog').last().waitFor({ state: 'visible' });
    await page.getByRole('tab', { name: /3\. (Thanh toán|TT)/ }).first().click();
    await page.waitForTimeout(1200);
}

async function openAddPayment(page, amount) {
    await page.getByRole('button', { name: /Thêm thanh toán/ }).first().click();
    const dlg = page.getByRole('dialog').last();
    await dlg.getByText('Thêm Đợt Thanh Toán').waitFor({ state: 'visible' });
    if (amount !== undefined) {
        const input = dlg.getByRole('spinbutton').first();
        await input.fill(String(amount));
    }
    await page.waitForTimeout(500);
    return dlg;
}

async function softClick(locator) {
    if (await locator.first().isVisible().catch(() => false)) {
        await locator.first().click({ force: true }).catch(() => {});
        return true;
    }
    return false;
}

const custom = fn => ({ type: 'custom', fn: async ctx => fn(ctx.page) });
const step = (stepIndex, file, ...actions) => ({ stepIndex, file, actions });

export default {
    'FIN-001': {
        route: '/finance', role: 'Kế Toán', setup,
        steps: [
            step(1, 'FIN-001-step-02-vi.webp', custom(async page => {
                await gotoFinanceTab(page, 'CATEGORIES');
                await page.getByRole('textbox', { name: /Tên danh mục/ }).fill('Vận chuyển Test 01');
            })),
            step(2, 'FIN-001-step-03-vi.webp', custom(async page => {
                await page.getByRole('button', { name: /Thêm Danh mục/ }).last().click();
                await page.getByText(/Đã thêm danh mục mới/).waitFor({ state: 'visible' }).catch(() => {});
                await page.waitForTimeout(600);
            })),
        ],
    },
    'FIN-006': {
        route: '/orders', role: 'Kế Toán', setup,
        steps: [
            step(2, 'FIN-006-step-02-vi.webp', custom(async page => {
                await openOrderPayments(page);
                await openAddPayment(page, 100000);
            })),
            step(3, 'FIN-006-step-03-vi.webp', custom(async page => {
                const dlg = page.getByRole('dialog').last();
                await dlg.getByText('Thanh Toán', { exact: true }).first().click();
                await page.waitForTimeout(400);
            })),
        ],
    },
    'FIN-009': {
        route: '/orders', role: 'Kế Toán', setup,
        steps: [
            step(2, 'FIN-009-step-02-vi.webp', custom(async page => {
                await openOrderPayments(page);
            })),
        ],
    },
    'FIN-008': {
        route: '/finance', role: 'Kế Toán', setup,
        steps: [
            step(1, 'FIN-008-step-02-vi.webp', custom(async page => { await gotoFinanceTab(page, 'CASHFLOW'); })),
        ],
    },
    'FIN-011': {
        route: '/orders', role: 'Kế Toán', setup,
        steps: [
            step(1, 'FIN-011-step-02-vi.webp', custom(async page => {
                await openOrderPayments(page, /DEMO-S06-SO/i);
                await openAddPayment(page, 5000000);
                await page.waitForTimeout(500);
            })),
            step(2, 'FIN-011-step-03-vi.webp', custom(async page => {
                await softClick(page.getByRole('dialog').last().getByText('Hoàn tiền mặt'));
                await page.waitForTimeout(400);
            })),
        ],
    },
    'FIN-015': {
        route: '/finance', role: 'Kế Toán', setup,
        steps: [
            step(1, 'FIN-015-step-02-vi.webp', custom(async page => {
                await gotoFinanceTab(page, 'INCOME');
                const row = page.getByRole('row').filter({ has: page.getByRole('button') }).nth(1);
                await row.getByRole('img', { name: /edit/ }).first().click({ force: true }).catch(() => {});
                await page.waitForTimeout(800);
            })),
            step(2, 'FIN-015-step-03-vi.webp', custom(async page => {
                await softClick(page.getByRole('button', { name: /Hủy|Đóng|Cancel/ }).last());
                await page.waitForTimeout(500);
                const row = page.getByRole('row').filter({ has: page.getByRole('button') }).nth(1);
                await row.getByRole('img', { name: /(book|audit|check)/ }).first().click({ force: true }).catch(() => {});
                await page.waitForTimeout(800);
            })),
        ],
    },
    'FIN-016': {
        route: '/orders', role: 'Kế Toán', setup,
        steps: [
            step(1, 'FIN-016-step-02-vi.webp', custom(async page => {
                await openOrderPayments(page, /DEMO-S06-SO/i);
                const draft = page.getByText(/Nháp \(Chờ TT\)/).first();
                if (!(await draft.isVisible().catch(() => false))) {
                    const dlg = await openAddPayment(page, 100000);
                    await dlg.getByRole('button', { name: /Tạo Nháp/ }).click();
                    await draft.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
                }
                await page.waitForTimeout(500);
            })),
            step(2, 'FIN-016-step-03-vi.webp', custom(async page => {
                // Dừng ở hộp xác nhận xóa, không bấm "Xóa".
                const row = page.getByRole('row', { name: /Nháp/ }).first();
                await row.getByRole('img', { name: /delete/ }).first().click({ force: true }).catch(() => {});
                await page.waitForTimeout(600);
            })),
        ],
    },
    'FIN-017': {
        route: '/finance', role: 'Kế Toán', setup,
        steps: [
            step(1, 'FIN-017-step-02-vi.webp', custom(async page => { await gotoFinanceTab(page, 'CASHFLOW'); })),
            step(2, 'FIN-017-step-03-vi.webp', custom(async page => {
                await softClick(page.getByText(/^(30 ngày|90 ngày|Tháng này|Năm nay)/));
                await page.waitForTimeout(1200);
            })),
        ],
    },
    'FIN-018': {
        route: '/inventory/deliveries', role: 'Kế Toán', setup,
        steps: [
            step(1, 'FIN-018-step-02-vi.webp', custom(async page => {
                await page.goto('https://erp4u-demo.conix.cloud/inventory/deliveries', { waitUntil: 'domcontentloaded' });
                await page.getByRole('row', { name: /DEMO-S0/ }).first().waitFor({ state: 'visible' });
                await page.waitForTimeout(800);
            })),
        ],
    },
    'FIN-021': {
        route: '/finance', role: 'Kế Toán', setup,
        steps: [
            step(1, 'FIN-021-step-02-vi.webp', custom(async page => { await gotoFinanceTab(page, 'REPORT'); })),
            step(2, 'FIN-021-step-03-vi.webp', custom(async page => {
                await page.getByText(/Cơ cấu Khoản Thu/).first().scrollIntoViewIfNeeded().catch(() => {});
                await page.waitForTimeout(800);
            })),
        ],
    },
    'FIN-002': {
        route: '/finance', role: 'Kế Toán', setup,
        steps: [
            step(0, 'FIN-002-step-01-vi.webp', custom(async page => { await gotoFinanceTab(page, 'CASH_ACCOUNTS'); })),
            step(1, 'FIN-002-step-02-vi.webp', custom(async page => { await gotoFinanceTab(page, 'LEDGER'); })),
            step(2, 'FIN-002-step-03-vi.webp', custom(async page => {
                await page.getByText(/Số dư cuối kỳ/).first().scrollIntoViewIfNeeded().catch(() => {});
                await page.waitForTimeout(500);
            })),
        ],
    },
    'FIN-010': {
        route: '/orders', role: 'Kế Toán', setup,
        steps: [
            step(0, 'FIN-010-step-01-vi.webp', custom(async page => {
                await openOrderPayments(page, /DEMO-S06-SO/i);
                await openAddPayment(page, 5000000);
            })),
            step(1, 'FIN-010-step-02-vi.webp', custom(async page => {
                await softClick(page.getByRole('dialog').last().getByText(/Tạo Credit/));
                await page.waitForTimeout(500);
            })),
        ],
    },
    'FIN-022': {
        route: '/finance', role: 'Kế Toán', setup,
        steps: [
            step(0, 'FIN-022-step-01-vi.webp', custom(async page => { await gotoFinanceTab(page, 'PERIODS'); })),
        ],
    },
    'FIN-023': {
        route: '/finance', role: 'Kế Toán', setup,
        steps: [
            step(1, 'FIN-023-step-02-vi.webp', custom(async page => { await gotoFinanceTab(page, 'CUSTOMER_OPENING'); })),
            step(2, 'FIN-023-step-03-vi.webp', custom(async page => {
                await softClick(page.getByRole('button', { name: /Nhập|Thêm/ }).filter({ hasNotText: /Làm mới/ }));
                await page.waitForTimeout(800);
            })),
        ],
    },
};
