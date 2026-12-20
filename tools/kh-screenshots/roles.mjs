import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const DEMO_ROLES = Object.freeze({
    ADMIN: 'Admin',
    SALES: 'Kinh Doanh',
    WAREHOUSE: 'Quản Lý Kho',
    ACCOUNTANT: 'Kế Toán',
    HR: 'Nhân Sự',
});

const ROLE_ALIASES = new Map([
    ['admin', DEMO_ROLES.ADMIN],
    ['quản trị', DEMO_ROLES.ADMIN],
    ['quản trị viên', DEMO_ROLES.ADMIN],
    ['kinh doanh', DEMO_ROLES.SALES],
    ['bán hàng', DEMO_ROLES.SALES],
    ['nhân viên bán hàng', DEMO_ROLES.SALES],
    ['quản lý bán hàng', DEMO_ROLES.SALES],
    ['sales', DEMO_ROLES.SALES],
    ['quản lý kho', DEMO_ROLES.WAREHOUSE],
    ['thủ kho', DEMO_ROLES.WAREHOUSE],
    ['kho', DEMO_ROLES.WAREHOUSE],
    ['kế toán', DEMO_ROLES.ACCOUNTANT],
    ['kế toán trưởng', DEMO_ROLES.ACCOUNTANT],
    ['nhân sự', DEMO_ROLES.HR],
    ['hr', DEMO_ROLES.HR],
]);

/**
 * Map Knowledge Hub article metadata (audience, permissions, category, id)
 * to one of the Demo Login roles without storing or exposing credentials.
 */
export function resolveDemoRole(article = {}) {
    if (article.role) {
        const direct = ROLE_ALIASES.get(String(article.role).trim().toLowerCase());
        if (direct) return direct;
        if (Object.values(DEMO_ROLES).includes(article.role)) return article.role;
    }

    const audiences = Array.isArray(article.audience)
        ? article.audience.map(a => String(a).toLowerCase())
        : [];

    for (const aud of audiences) {
        if (aud.includes('quản trị') || aud.includes('admin')) return DEMO_ROLES.ADMIN;
        if (aud.includes('kế toán')) return DEMO_ROLES.ACCOUNTANT;
        if (aud.includes('thủ kho') || aud.includes('quản lý kho') || /\bkho\b/u.test(aud)) {
            return DEMO_ROLES.WAREHOUSE;
        }
        if (aud.includes('nhân sự') || /\bhr\b/u.test(aud)) return DEMO_ROLES.HR;
    }

    const perms = Array.isArray(article.permissions) ? article.permissions : [];
    const hasMod = mod => perms.some(p => p?.module === mod || p?.orModule === mod);
    const hasWrite = mod => perms.some(
        p => (p?.module === mod || p?.orModule === mod) && ['create', 'update', 'delete'].includes(p?.action),
    );

    if (hasMod('SYSTEM') || hasMod('SETTINGS') || hasMod('USERS')) return DEMO_ROLES.ADMIN;
    if (hasWrite('FINANCE') || (hasMod('FINANCE') && !hasMod('SALES'))) return DEMO_ROLES.ACCOUNTANT;
    if (hasMod('HR') || hasMod('PAYROLL')) return DEMO_ROLES.HR;
    if ((hasMod('INVENTORY') || hasMod('WAREHOUSE')) && !hasMod('SALES')) return DEMO_ROLES.WAREHOUSE;

    for (const aud of audiences) {
        if (aud.includes('bán hàng') || aud.includes('kinh doanh') || aud.includes('sales')) {
            return DEMO_ROLES.SALES;
        }
    }

    if (hasMod('SALES')) return DEMO_ROLES.SALES;
    if (hasMod('INVENTORY') || hasMod('WAREHOUSE')) return DEMO_ROLES.WAREHOUSE;

    const category = String(article.category ?? '').toUpperCase();
    const id = String(article.id ?? article.articleId ?? '').toUpperCase();
    if (category === 'FINANCE' || id.startsWith('FIN-')) return DEMO_ROLES.ACCOUNTANT;
    if (category === 'INVENTORY' || id.startsWith('INV-')) return DEMO_ROLES.WAREHOUSE;
    if (category === 'HR' || id.startsWith('HR-')) return DEMO_ROLES.HR;
    if (category === 'ADMIN' || id.startsWith('ADM-')) return DEMO_ROLES.ADMIN;

    return DEMO_ROLES.SALES;
}

/**
 * Resolve Chromium executable path, falling back to newer cached ms-playwright builds
 * when Playwright's pinned revision isn't downloaded.
 */
export function resolveChromiumExecutable(defaultPath) {
    if (defaultPath && existsSync(defaultPath)) return defaultPath;
    if (process.platform !== 'win32') return undefined;
    const cacheDir = join(homedir(), 'AppData', 'Local', 'ms-playwright');
    if (!existsSync(cacheDir)) return undefined;
    // Ưu tiên chrome-headless-shell: bản chrome.exe đầy đủ ở chế độ headless quay video
    // bị hụt ~90px đáy khung (dải xám), headless-shell quay đủ 1440x900.
    const names = readdirSync(cacheDir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
    const byVersion = prefix => names.filter(n => n.startsWith(prefix)).sort().reverse();
    for (const dir of byVersion('chromium_headless_shell-')) {
        for (const rel of ['chrome-headless-shell-win64/chrome-headless-shell.exe', 'chrome-win/headless_shell.exe']) {
            const candidate = join(cacheDir, dir, rel);
            if (existsSync(candidate)) return candidate;
        }
    }
    for (const dir of byVersion('chromium-')) {
        for (const rel of ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe']) {
            const candidate = join(cacheDir, dir, rel);
            if (existsSync(candidate)) return candidate;
        }
    }
    return undefined;
}

/**
 * Log in via the Demo Account modal button without reading, storing, or logging
 * any passwords or tokens.
 */
export async function loginWithDemoButton(page, base, roleName, { timeout = 20_000, onBeforeLogin } = {}) {
    const loginUrl = new URL('/login', base).href;
    const loginResponse = response => response.url() === new URL('/api/auth/login', base).href
        && response.request().method() === 'POST';

    const resp = await page.goto(loginUrl, { waitUntil: 'domcontentloaded' });
    if (resp && resp.status() >= 400) {
        throw new Error(`HTTP ${resp.status()} tại ${loginUrl}`);
    }

    const demoButton = page.getByRole('button', { name: /Danh sách tài khoản Demo/i });
    await demoButton.waitFor({ state: 'visible', timeout });
    await demoButton.click();

    const dialog = page.getByRole('dialog');
    await dialog.waitFor({ state: 'visible', timeout });

    const card = dialog.locator('div')
        .filter({ hasText: roleName })
        .filter({ has: page.getByRole('button', { name: /Đăng nhập ngay/i }) })
        .last();
    const loginNow = card.getByRole('button', { name: /Đăng nhập ngay/i });
    await loginNow.waitFor({ state: 'visible', timeout });

    onBeforeLogin?.();
    const [auth] = await Promise.all([
        page.waitForResponse(loginResponse, { timeout }),
        loginNow.click(),
    ]);
    if (auth.status() >= 400) {
        throw new Error(`Đăng nhập demo thất bại (HTTP ${auth.status()}) cho vai trò ${roleName}`);
    }
    await page.waitForURL(new URL('/', base).href, { waitUntil: 'domcontentloaded', timeout });
}
