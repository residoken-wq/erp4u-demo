/**
 * Kịch bản Playwright cho nhóm bài Knowledge Hub Quản trị (`admin.ts`).
 * Chỉ chụp màn hình không nhạy cảm (/finance, /users, /orders); không chụp /system/settings.
 * Không đổi quyền, không lưu biểu mẫu: các hộp thoại dừng trước khi bấm xác nhận.
 * Sidebar và cột định danh người dùng được làm mờ bằng CSS trước khi chụp.
 */

const BASE = 'https://erp4u-demo.conix.cloud';
const ROLE = 'Admin';

async function blurSidebar({ page }) {
    await page.addInitScript(() => {
        const add = () => {
            if (document.getElementById('kh-blur')) return;
            const style = document.createElement('style');
            style.id = 'kh-blur';
            style.textContent = '.ant-layout-sider { filter: blur(7px) !important; }'
                + ' .kh-blur { filter: blur(6px) !important; }';
            document.head?.appendChild(style);
        };
        document.addEventListener('DOMContentLoaded', add);
        add();
    });
}

const setup = [{ type: 'custom', fn: blurSidebar }];
const custom = fn => ({ type: 'custom', fn: async ctx => fn(ctx.page) });
const step = (stepIndex, file, ...actions) => ({ stepIndex, file, actions });

async function openFinanceReport(page) {
    await page.goto(`${BASE}/finance?tab=REPORT`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('tab', { name: /Báo Cáo & Thống Kê/ }).first().waitFor({ state: 'visible' });
    await page.waitForTimeout(2000);
}

async function openUsers(page) {
    await page.goto(`${BASE}/users`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('table').first().waitFor({ state: 'visible' });
    await page.waitForTimeout(800);
    // Làm mờ cột Username / Email / SĐT để không lộ định danh.
    await page.getByRole('row').evaluateAll(rows => rows.forEach(r => {
        r.querySelectorAll('td').forEach((td, i) => { if (i < 4) td.classList.add('kh-blur'); });
    })).catch(() => {});
}

async function openChangePassword(page) {
    await openUsers(page);
    const btn = page.getByRole('button', { name: /lock/i }).first();
    await btn.waitFor({ state: 'visible' });
    await btn.click();
    await page.getByRole('dialog').last().waitFor({ state: 'visible' });
    await page.getByRole('dialog').last().getByText(/Đổi mật khẩu cho/).evaluate(el => el.classList.add('kh-blur')).catch(() => {});
    await page.waitForTimeout(400);
}

export default {
    'ADM-012': {
        route: '/finance', role: ROLE, setup,
        steps: [
            step(0, 'ADM-012-step-01-vi.png', custom(openFinanceReport)),
            step(1, 'ADM-012-step-02-vi.png', custom(async page => {
                await page.getByRole('button', { name: /Xuất Excel/ }).first().scrollIntoViewIfNeeded().catch(() => {});
                await page.waitForTimeout(600);
            })),
        ],
    },
    'ADM-014': {
        route: '/users', role: ROLE, setup,
        steps: [
            step(0, 'ADM-014-step-01-vi.png', custom(openChangePassword)),
            // Ô mật khẩu là Input.Password (hiển thị dấu chấm); KHÔNG bấm OK.
            step(1, 'ADM-014-step-02-vi.png', custom(async page => {
                await page.getByRole('dialog').last().getByPlaceholder(/Nhập mật khẩu mới/).fill('Demo1234x');
                await page.waitForTimeout(300);
            })),
        ],
    },
    'ADM-019': {
        route: '/orders', role: ROLE, setup,
        steps: [
            step(0, 'ADM-019-step-01-vi.png', custom(async page => {
                await page.goto(`${BASE}/orders`, { waitUntil: 'domcontentloaded' });
                await page.getByRole('table').first().waitFor({ state: 'visible' });
                await page.waitForTimeout(1500);
            })),
        ],
    },
};
