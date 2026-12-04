import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { generateManifest, root } from './manifest.mjs';
import { screenshotDir } from './apply.mjs';

const timeout = 20_000;
const reportPath = new URL('capture-report.json', import.meta.url);
const missing = ['KH_SHOT_USER', 'KH_SHOT_PASSWORD'].filter(name => !process.env[name]);
if (missing.length) {
    console.error(`Thiếu biến môi trường bắt buộc: ${missing.join(', ')}.`);
    process.exit(1);
}
const credentials = { user: process.env.KH_SHOT_USER, password: process.env.KH_SHOT_PASSWORD };
delete process.env.KH_SHOT_USER;
delete process.env.KH_SHOT_PASSWORD;

class CaptureError extends Error {
    constructor(status, reason, httpStatus) {
        super(reason);
        this.status = status;
        this.httpStatus = httpStatus;
    }
}

function failure(error) {
    if (error instanceof CaptureError) {
        return { status: error.status, reason: error.message, httpStatus: error.httpStatus };
    }
    return { status: error?.name === 'TimeoutError' ? 'timeout' : 'error' };
}

function checkHttp(code) {
    if (code >= 400) throw new CaptureError(code === 403 ? '403' : 'http-error', 'http', code);
}

async function settle(page) {
    await page.waitForLoadState('networkidle', { timeout });
    await page.locator('.ant-spin-spinning:visible').first().waitFor({ state: 'hidden', timeout });
}

async function save(page, encoder, entry, directory) {
    const png = await page.screenshot({
        timeout,
        animations: 'disabled',
        mask: [
            page.locator('header .ant-dropdown-trigger:has(.ant-avatar)'),
            page.locator('header .ant-avatar'),
            page.locator('[data-sensitive], input[type="password"], input[autocomplete="current-password"]'),
        ],
    });
    let bytes = png;
    if (entry.file.toLowerCase().endsWith('.webp')) {
        const webp = await encoder.evaluate(async data => {
            const image = new Image();
            image.src = 'data:image/png;base64,' + data;
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = image.naturalWidth;
            canvas.height = image.naturalHeight;
            canvas.getContext('2d').drawImage(image, 0, 0);
            return canvas.toDataURL('image/webp', 0.95);
        }, png.toString('base64'));
        const prefix = 'data:image/webp;base64,';
        if (!webp.startsWith(prefix)) throw new CaptureError('error', 'webp-encoding');
        bytes = Buffer.from(webp.slice(prefix.length), 'base64');
    }
    await writeFile(resolve(directory, entry.file), bytes);
}

async function run() {
    const only = process.env.KH_SHOT_ONLY ?? '';
    const entries = (await generateManifest()).filter(entry => entry.file.startsWith(only));
    const report = entries.map(({ file, note, skip, route }) => {
        if (skip) return { file, note, status: 'skip', reason: skip };
        if (/^\/system\/settings\/?(?:[?#]|$)/.test(route)) {
            return { file, note, status: 'skip', reason: 'sensitive-settings' };
        }
        return { file, note };
    });
    let browser;
    let stage = 'configuration';
    let failed = false;
    try {
        if (!report.some(row => !row.status)) return;
        const base = new URL(process.env.KH_SHOT_BASE_URL ?? 'https://erp4u-demo.conix.cloud');
        if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) {
            throw new CaptureError('error', 'invalid-base-url');
        }
        const directory = resolve(root, screenshotDir);
        await mkdir(directory, { recursive: true });
        stage = 'browser';
        delete process.env.DEBUG;
        delete process.env.PWDEBUG;
        const { chromium } = await import('playwright');
        browser = await chromium.launch({ timeout });
        const context = await browser.newContext({
            viewport: { width: 1440, height: 900 },
            locale: 'vi-VN',
            colorScheme: 'light',
            serviceWorkers: 'block',
        });
        let mayLogin = false;
        await context.route('**/*', async route => {
            const request = route.request();
            const url = new URL(request.url());
            if (url.origin === base.origin && mayLogin && request.method() === 'POST'
                && url.pathname === '/api/auth/login') {
                mayLogin = false;
                await route.continue();
            } else if (['GET', 'HEAD', 'OPTIONS'].includes(request.method())
                && (!request.isNavigationRequest() || url.origin === base.origin)) {
                await route.continue();
            } else {
                await route.abort();
            }
        });
        const page = await context.newPage();
        const encoder = entries.some(entry => entry.file.toLowerCase().endsWith('.webp'))
            ? await context.newPage() : undefined;
        page.setDefaultTimeout(timeout);
        page.setDefaultNavigationTimeout(timeout);
        const loginUrl = new URL('/login', base).href;
        const loginResponse = response => response.url() === new URL('/api/auth/login', base).href
            && response.request().method() === 'POST';

        stage = 'login';
        checkHttp((await page.goto(loginUrl, { waitUntil: 'domcontentloaded' }))?.status());
        const username = page.locator('#login_form_username');
        await username.waitFor({ state: 'visible' });
        for (const [index, entry] of entries.entries()) {
            const row = report[index];
            if (row.status || entry.route !== '/login') continue;
            try {
                await settle(page);
                await save(page, encoder, entry, directory);
                row.status = 'ok';
            } catch (error) {
                Object.assign(row, failure(error));
                failed = true;
            }
        }
        if (!report.some(row => !row.status)) return;

        await username.fill(credentials.user);
        await page.locator('#login_form_password').fill(credentials.password);
        mayLogin = true;
        const [auth] = await Promise.all([
            page.waitForResponse(loginResponse, { timeout }),
            page.locator('form#login_form button[type="submit"]').click(),
        ]);
        checkHttp(auth.status());
        await page.waitForURL(new URL('/', base).href, { waitUntil: 'domcontentloaded', timeout });

        stage = 'capture';
        for (const [index, entry] of entries.entries()) {
            const row = report[index];
            if (row.status) continue;
            const target = new URL(entry.route, base);
            const apiErrors = [];
            const onResponse = response => {
                const url = new URL(response.url());
                if (url.origin === base.origin && url.pathname.startsWith('/api/') && response.status() >= 400) {
                    apiErrors.push(response.status());
                }
            };
            page.on('response', onResponse);
            try {
                checkHttp((await page.goto(target.href, { waitUntil: 'domcontentloaded' }))?.status());
                await settle(page);
                checkHttp(apiErrors.includes(403) ? 403 : apiErrors[0]);
                if (await page.getByRole('heading', { name: 'Không tìm thấy trang hoặc bạn không có quyền truy cập.' }).isVisible()) {
                    throw new CaptureError('403', 'route-unavailable-or-forbidden');
                }
                if (page.url() !== target.href) throw new CaptureError('error', 'unexpected-redirect');
                await save(page, encoder, entry, directory);
                row.status = 'ok';
                row.reason = 'page-only';
            } catch (error) {
                Object.assign(row, failure(error));
                failed = true;
            } finally {
                page.off('response', onResponse);
            }
        }
    } catch (error) {
        failed = true;
        for (const row of report) {
            if (!row.status) Object.assign(row, failure(error), { stage });
        }
        console.error(`Không hoàn thành bước ${stage}. Xem capture-report.json.`);
    } finally {
        await browser?.close().catch(() => { failed = true; });
        await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
        console.log(`Ảnh: ${report.filter(row => row.status === 'ok').length} thành công, ${report.filter(row => row.status === 'skip').length} bỏ qua.`);
        if (failed) process.exitCode = 1;
    }
}

try {
    await run();
} catch {
    console.error('Không thể tạo manifest hoặc ghi báo cáo chụp ảnh.');
    process.exitCode = 1;
}
