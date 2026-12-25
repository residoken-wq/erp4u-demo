import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateManifest, readAllArticleMetadata, root } from './manifest.mjs';
import { screenshotDir } from './apply.mjs';
import { loginWithDemoButton, resolveChromiumExecutable, resolveDemoRole } from './roles.mjs';
import { BRANDED_SPEED, MAX_BRANDED_VIDEO_SECONDS, finalizeBrandedVideo, findFullFfmpeg } from './video.mjs';
import { writeBackgroundMusic } from './music.mjs';
import { SIDEBAR_BLUR_CSS, executeScenarioStep, loadScenarios, settlePage } from './scenarios.mjs';
import { finalizeVideo, findFfmpegExecutable } from './video.mjs';
import { CURSOR_SCRIPT, takeStill } from './cursor-overlay.mjs';
import { SENSITIVE_FIELD_CSS, SENSITIVE_FIELD_SCRIPT, SENSITIVE_FIELD_SOURCE } from './sensitive-blur.mjs';
import { INTRO_MS, OUTRO_MS, WATERMARK_SCRIPT, introHtml, outroHtml, playBrandCard } from './branding.mjs';

const timeout = 20_000;
const MAX_IMAGE_BYTES = 150 * 1024;
const reportPath = new URL('capture-report.json', import.meta.url);
const scenariosDir = fileURLToPath(new URL('scenarios/', import.meta.url));
const mediaRoot = resolve(root, '.agent/tmp/kh-media');

const isCli = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
const loginMode = isCli ? process.env.KH_SHOT_LOGIN ?? 'env' : null;
if (isCli && !['env', 'demo-button'].includes(loginMode)) {
    console.error(`Chế độ KH_SHOT_LOGIN không hợp lệ: ${loginMode}. Chỉ hỗ trợ 'env' hoặc 'demo-button'.`);
    process.exit(1);
}

let credentials = null;
if (loginMode === 'env') {
    const missing = ['KH_SHOT_USER', 'KH_SHOT_PASSWORD'].filter(name => !process.env[name]);
    if (missing.length) {
        console.error(`Thiếu biến môi trường bắt buộc: ${missing.join(', ')}.`);
        process.exit(1);
    }
    credentials = { user: process.env.KH_SHOT_USER, password: process.env.KH_SHOT_PASSWORD };
    delete process.env.KH_SHOT_USER;
    delete process.env.KH_SHOT_PASSWORD;
}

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
    return {
        status: error?.name === 'TimeoutError' ? 'timeout' : 'error',
        reason: error?.message ? String(error.message).slice(0, 240) : undefined,
    };
}

function checkHttp(code) {
    if (code >= 400) throw new CaptureError(code === 403 ? '403' : 'http-error', 'http', code);
}

function isSensitiveSettingsRoute(route) {
    return /^\/system\/settings\/?(?:[?#]|$)/.test(route);
}

// Danh sách cho phép TƯỜNG MINH (chủ duyệt 22/12): bài → tab duy nhất được quay (chỉ xem).
export const SETTINGS_TAB_ALLOWLIST = new Map([
    ['ADM-002', 'print_branding'],
    ['ADM-003', 'contracts'],
    ['ADM-026', 'delivery_notice'],
    ['ADM-027', 'cost_formula'],
    ['GS-003', 'company'],
    ['ADM-029', 'print_branding'],
    ['ADM-030', 'print_studio'],
    ['ADM-031', 'dashboard_layout'],
    ['ADM-032', 'operations'],
]);

/** true nếu route là `/system/settings?tab=<tab>` đúng tab đã duyệt cho bài đó (không tham số khác). */
export function isAllowedSettingsRoute(articleId, route) {
    const tab = SETTINGS_TAB_ALLOWLIST.get(articleId);
    if (!tab || typeof route !== 'string') return false;
    let url;
    try {
        url = new URL(route, 'http://x.invalid');
    } catch {
        return false;
    }
    if (url.hash || !/^\/system\/settings\/?$/.test(url.pathname)) return false;
    const keys = [...url.searchParams.keys()];
    return keys.length === 1 && keys[0] === 'tab' && url.searchParams.get('tab') === tab;
}

/** Mọi `goto` tới /system/settings trong kịch bản của bài được phép cũng phải đúng tab. */
function scenarioSettingsGotosAllowed(articleId, scenario) {
    const actions = [...(scenario?.setup ?? []), ...(scenario?.steps ?? []).flatMap(s => s.actions)];
    return actions.every(a => a.type !== 'goto' || !isSensitiveSettingsRoute(a.path) || isAllowedSettingsRoute(articleId, a.path));
}

export function isBlockedMutationPath(pathname) {
    let path;
    try {
        path = decodeURIComponent(pathname).toLowerCase();
    } catch {
        return true;
    }
    if (path.includes('%')) return true;
    const parts = path.split(/[^a-z0-9]+/);
    const blocked = /^(zns|zalo|emails?|smtp|sms|webhooks?|lalamove|ghn|ghtk|ahamove|payments?|vnpay|momo|users?|roles?|permissions?|settings|system|apikeys?|delete)$/;
    return parts.some(part => blocked.test(part))
        || /\bapi[-_/]+keys?\b/.test(path)
        || (parts.includes('marketing') && parts.some(p => /^(send|broadcast)$/.test(p)))
        || (parts.includes('shipping') && parts.some(p => /^(book|booking|bookings)$/.test(p)));
}

function isAllowedSystemConfigWrite(request, url, allowedConfigKeys) {
    if (request.method() !== 'POST' || url.pathname !== '/api/system/config' || !allowedConfigKeys?.length) {
        return false;
    }
    try {
        const body = request.postDataJSON();
        return typeof body?.key === 'string' && allowedConfigKeys.includes(body.key);
    } catch {
        return false;
    }
}

async function writeWebp(encoder, png, directory, file) {
    let bytes;
    for (const quality of [0.9, 0.8, 0.7, 0.6]) {
        const webp = await encoder.evaluate(async ({ data, q }) => {
            const image = new Image();
            image.src = 'data:image/png;base64,' + data;
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = image.naturalWidth;
            canvas.height = image.naturalHeight;
            canvas.getContext('2d').drawImage(image, 0, 0);
            return canvas.toDataURL('image/webp', q);
        }, { data: png.toString('base64'), q: quality });
        const prefix = 'data:image/webp;base64,';
        if (!webp.startsWith(prefix)) throw new CaptureError('error', 'webp-encoding');
        bytes = Buffer.from(webp.slice(prefix.length), 'base64');
        if (bytes.length <= MAX_IMAGE_BYTES) break;
    }
    await writeFile(resolve(directory, file), bytes);
    return { file, bytes: bytes.length };
}

async function optimizeAndWriteImage(page, encoder, filename, directory) {
    if (!(await page.locator('style[data-kh-blur]').count())) {
        await page.addStyleTag({ content: SIDEBAR_BLUR_CSS }).then(h => h.evaluate(el => el.setAttribute('data-kh-blur', '1'))).catch(() => {});
    }
    const png = await takeStill(page, {
        timeout,
        animations: 'disabled',
        maskColor: '#cbd5e1',
        mask: [
            page.locator('header .ant-dropdown-trigger:has(.ant-avatar)'),
            page.locator('header .ant-avatar'),
            page.locator('[data-sensitive], [data-kh-sensitive-field], input[type="password"], input[autocomplete="current-password"]'),
        ],
    });
    const outPath = resolve(directory, filename);
    let bytes = png;

    if (filename.toLowerCase().endsWith('.webp')) {
        return writeWebp(encoder, png, directory, filename);
    }

    await writeFile(outPath, bytes);
    if (bytes.length > MAX_IMAGE_BYTES) {
        const ffmpegBin = findFfmpegExecutable();
        if (ffmpegBin) {
            const optPath = outPath + '.opt.png';
            const res = spawnSync(
                ffmpegBin,
                [
                    '-y',
                    '-i', outPath,
                    '-vf', 'split[s0][s1];[s0]palettegen=max_colors=256:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer',
                    optPath,
                ],
                { encoding: 'utf8', timeout: 30_000 },
            );
            if (res.status === 0 && existsSync(optPath)) {
                const optStat = await stat(optPath);
                if (optStat.size < bytes.length) {
                    const optBuf = await readFile(optPath);
                    await writeFile(outPath, optBuf);
                    bytes = optBuf;
                }
            }
            await rm(optPath, { force: true });
        }
    }
    if (bytes.length > MAX_IMAGE_BYTES && /\.png$/i.test(filename)) {
        const result = await writeWebp(encoder, png, directory, filename.replace(/\.png$/i, '.webp'));
        await rm(outPath);
        return result;
    }
    return { file: filename, bytes: bytes.length };
}

async function discoverScenarios() {
    const merged = new Map();
    const explicit = process.env.KH_SHOT_SCENARIOS;
    if (explicit) {
        for (const p of explicit.split(',').map(s => s.trim()).filter(Boolean)) {
            const loaded = await loadScenarios(resolve(fileURLToPath(new URL('.', import.meta.url)), p));
            for (const [k, v] of loaded) merged.set(k, v);
        }
        return merged;
    }
    if (!existsSync(scenariosDir)) return merged;
    const { readdir } = await import('node:fs/promises');
    const files = await readdir(scenariosDir, { withFileTypes: true });
    for (const file of files) {
        if (!file.isFile() || !file.name.endsWith('.mjs')) continue;
        const loaded = await loadScenarios(join(scenariosDir, file.name));
        for (const [k, v] of loaded) merged.set(k, v);
    }
    return merged;
}

function defaultStepFilename(articleId, stepIndex, preferredExt = 'png') {
    const num = String(stepIndex).padStart(2, '0');
    return `${articleId}-step-${num}-vi.${preferredExt}`;
}

export async function buildWorkItems(scenarios, metaMap) {
    const only = process.env.KH_SHOT_ONLY ?? '';
    const articleFilter = process.env.KH_SHOT_ARTICLES
        ? new Set(process.env.KH_SHOT_ARTICLES.split(',').map(s => s.trim()).filter(Boolean))
        : null;

    const manifestEntries = await generateManifest();
    const itemsByArticle = new Map();

    for (const entry of manifestEntries) {
        if (only && !entry.file.startsWith(only) && !entry.articleId.startsWith(only)) continue;
        if (articleFilter && !articleFilter.has(entry.articleId)) continue;
        if (!itemsByArticle.has(entry.articleId)) {
            itemsByArticle.set(entry.articleId, {
                articleId: entry.articleId,
                todos: [],
            });
        }
        itemsByArticle.get(entry.articleId).todos.push(entry);
    }

    // Also include scenario-defined articles without TODOs when filtered explicitly or matching KH_SHOT_ONLY
    for (const [articleId, scenario] of scenarios) {
        if (only && !articleId.startsWith(only)) continue;
        if (articleFilter && !articleFilter.has(articleId)) continue;
        if (!itemsByArticle.has(articleId)) {
            itemsByArticle.set(articleId, { articleId, todos: [] });
        }
    }

    const tasks = [];
    for (const [articleId, item] of itemsByArticle) {
        const meta = metaMap.get(articleId) ?? {};
        const scenario = scenarios.get(articleId) ?? null;
        const primaryTodo = item.todos[0] ?? null;
        const route = scenario?.route ?? primaryTodo?.route ?? meta.deepLink?.path ?? '';
        const role = resolveDemoRole({
            id: articleId,
            category: meta.category,
            audience: meta.audience,
            permissions: meta.permissions,
            role: scenario?.role,
        });

        if (!scenario && primaryTodo?.skip) {
            tasks.push({
                articleId,
                file: primaryTodo.file,
                note: primaryTodo.note,
                route,
                role,
                status: 'skip',
                reason: primaryTodo.skip,
            });
            continue;
        }
        if (isSensitiveSettingsRoute(route)
            && !(isAllowedSettingsRoute(articleId, route) && scenarioSettingsGotosAllowed(articleId, scenario))) {
            tasks.push({
                articleId,
                file: primaryTodo?.file ?? `${articleId}-step-01-vi.png`,
                note: primaryTodo?.note ?? '',
                route,
                role,
                status: 'skip',
                reason: 'sensitive-settings',
            });
            continue;
        }

        tasks.push({
            articleId,
            file: primaryTodo?.file ?? defaultStepFilename(articleId, 1, 'png'),
            note: primaryTodo?.note ?? '',
            route,
            role,
            meta,
            scenario,
            todos: item.todos,
        });
    }
    return tasks;
}

async function attachRouteGuard(context, base, { allowSameOriginWrite, allowedConfigKeys = [], getMayLogin, clearMayLogin }) {
    await context.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        const method = request.method();

        if (url.origin === base.origin && getMayLogin() && method === 'POST' && url.pathname === '/api/auth/login') {
            clearMayLogin();
            await route.continue();
            return;
        }
        if (['GET', 'HEAD', 'OPTIONS'].includes(method) && (!request.isNavigationRequest() || url.origin === base.origin)) {
            await route.continue();
            return;
        }
        if (allowSameOriginWrite && ['POST', 'PUT', 'PATCH'].includes(method) && url.origin === base.origin
            && (!isBlockedMutationPath(url.pathname) || isAllowedSystemConfigWrite(request, url, allowedConfigKeys))) {
            await route.continue();
            return;
        }
        await route.abort();
    });
}

async function createRoleSession(browser, base, roleName, timeoutMs) {
    const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        locale: 'vi-VN',
        colorScheme: 'light',
        serviceWorkers: 'block',
    });
    let mayLogin = false;
    await attachRouteGuard(context, base, {
        allowSameOriginWrite: false,
        getMayLogin: () => mayLogin,
        clearMayLogin: () => { mayLogin = false; },
    });
    const page = await context.newPage();
    page.setDefaultTimeout(timeoutMs);
    page.setDefaultNavigationTimeout(timeoutMs);
    try {
        if (loginMode === 'demo-button') {
            await loginWithDemoButton(page, base, roleName, {
                timeout: timeoutMs,
                onBeforeLogin: () => { mayLogin = true; },
            });
        } else {
            const loginUrl = new URL('/login', base).href;
            const loginResponse = response => response.url() === new URL('/api/auth/login', base).href
                && response.request().method() === 'POST';
            checkHttp((await page.goto(loginUrl, { waitUntil: 'domcontentloaded' }))?.status());
            const username = page.locator('#login_form_username');
            await username.waitFor({ state: 'visible' });
            await username.fill(credentials.user);
            await page.locator('#login_form_password').fill(credentials.password);
            mayLogin = true;
            const [auth] = await Promise.all([
                page.waitForResponse(loginResponse, { timeout: timeoutMs }),
                page.locator('form#login_form button[type="submit"]').click(),
            ]);
            checkHttp(auth.status());
            await page.waitForURL(new URL('/', base).href, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
        }
        await settlePage(page, { timeout: timeoutMs, pauseMs: 200 });
        return await context.storageState();
    } finally {
        await context.close();
    }
}

async function mergeReportRows(newRows) {
    const file = fileURLToPath(reportPath);
    if (!process.env.KH_SHOT_ARTICLES || !existsSync(file)) return newRows;
    try {
        const existing = JSON.parse(await readFile(file, 'utf8'));
        if (!Array.isArray(existing)) return newRows;
        const byKey = new Map(existing.map(r => [r.articleId ?? r.file, r]));
        for (const row of newRows) byKey.set(row.articleId ?? row.file, row);
        return Array.from(byKey.values());
    } catch {
        return newRows;
    }
}

async function run() {
    const scenarios = await discoverScenarios();
    const metaMap = await readAllArticleMetadata();
    const tasks = await buildWorkItems(scenarios, metaMap);
    const report = tasks.map(t => ({
        articleId: t.articleId,
        file: t.file,
        note: t.note,
        route: t.route,
        role: t.role,
        ...(t.status ? { status: t.status, reason: t.reason } : {}),
    }));

    let browser;
    let stage = 'configuration';
    let failed = false;
    const tmpVideoRoot = await mkdtemp(join(tmpdir(), 'kh-media-vid-'));
    let fullFfmpeg;
    let musicPath = null;
    const skipVideo = process.env.KH_SHOT_SKIP_VIDEO === '1';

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
        const executablePath = resolveChromiumExecutable(chromium.executablePath());
        browser = await chromium.launch({ timeout, ...(executablePath ? { executablePath } : {}) });

        const roleSessions = new Map();
        const getSessionForRole = async roleName => {
            const key = loginMode === 'env' ? '__env__' : roleName;
            if (!roleSessions.has(key)) {
                roleSessions.set(key, await createRoleSession(browser, base, roleName, timeout));
            }
            return roleSessions.get(key);
        };

        stage = 'capture';
        for (const [index, task] of tasks.entries()) {
            const row = report[index];
            if (row.status) continue;
            const startedAt = Date.now();
            const isLoginPage = task.route === '/login' && !task.scenario;
            const needsLogin = isLoginPage ? false : (task.scenario?.requiresLogin ?? true);
            const allowWrites = task.scenario?.allowSameOriginWrite === true;

            let storageState;
            if (needsLogin) {
                storageState = await getSessionForRole(task.role);
            }

            const recordVideo = !skipVideo && !isLoginPage
                ? { dir: join(tmpVideoRoot, task.articleId), size: { width: 1440, height: 900 } }
                : undefined;

            if (recordVideo) {
                await mkdir(recordVideo.dir, { recursive: true });
                if (task.scenario?.warnings.length) row.warnings = task.scenario.warnings;
                if (task.scenario?.result) row.result = task.scenario.result;
            }

            const context = await browser.newContext({
                viewport: { width: 1440, height: 900 },
                locale: 'vi-VN',
                colorScheme: 'light',
                serviceWorkers: 'block',
                permissions: ['clipboard-write'],
                ...(storageState ? { storageState } : {}),
                ...(recordVideo ? { recordVideo } : {}),
            });
            if (isAllowedSettingsRoute(task.articleId, task.route)) {
                await context.addInitScript(SENSITIVE_FIELD_SCRIPT, { css: SENSITIVE_FIELD_CSS, source: SENSITIVE_FIELD_SOURCE });
            }
            if (recordVideo) {
                await context.addInitScript(CURSOR_SCRIPT);
                await context.addInitScript(WATERMARK_SCRIPT);
                // Làm mờ sidebar ngay từ khung hình đầu (style tag sau settle đến muộn ~1s).
                await context.addInitScript(css => {
                    const put = () => {
                        if (document.head && !document.querySelector('style[data-kh-blur-init]')) {
                            const s = document.createElement('style');
                            s.setAttribute('data-kh-blur-init', '');
                            s.textContent = css;
                            document.head.append(s);
                        }
                    };
                    put();
                    document.addEventListener('DOMContentLoaded', put);
                }, SIDEBAR_BLUR_CSS);
            }
            await attachRouteGuard(context, base, {
                allowSameOriginWrite: allowWrites,
                allowedConfigKeys: task.scenario?.allowedConfigKeys ?? [],
                getMayLogin: () => false,
                clearMayLogin: () => {},
            });

            const page = await context.newPage();
            const videoHandle = recordVideo ? page.video() : null;
            page.setDefaultTimeout(timeout);
            page.setDefaultNavigationTimeout(timeout);

            const todoByStep = new Map((task.todos ?? []).map(t => [t.stepIndex, t]));
            const preferredExt = task.file.toLowerCase().endsWith('.webp') ? 'webp' : 'png';
            // Trang mã hoá WebP: context riêng (không quay video), chỉ tạo khi cần.
            // Mở tab mới làm trang chính bị coi là ẩn (lệnh chờ timeout, video dài),
            // nên luôn đưa trang chính lên trước sau mỗi lần mã hoá.
            let encoderContext = null;
            let encoderPage = null;
            const encoder = {
                async evaluate(fn, arg) {
                    if (!encoderPage) {
                        encoderContext = await browser.newContext();
                        encoderPage = await encoderContext.newPage();
                    }
                    try {
                        return await encoderPage.evaluate(fn, arg);
                    } finally {
                        await page.bringToFront().catch(() => {});
                    }
                },
            };

            const apiErrors = [];
            const onResponse = response => {
                try {
                    const url = new URL(response.url());
                    if (url.origin === base.origin && url.pathname.startsWith('/api/') && response.status() >= 400) {
                        apiErrors.push({ status: response.status(), path: url.pathname });
                    }
                } catch { /* ignore */ }
            };
            page.on('response', onResponse);

            const capturedSteps = [];
            let scenarioCtx = null;
            try {
                if (task.scenario) {
                    const ctx = scenarioCtx = {
                        recordVideo: Boolean(recordVideo),
                        base,
                        timeout,
                        articleId: task.articleId,
                        role: task.role,
                        getSessionForRole,
                        browser,
                        shared: {},
                    };
                    if (recordVideo) await playBrandCard(page, introHtml(), INTRO_MS);
                    for (const action of task.scenario.setup) {
                        const { executeAction } = await import('./scenarios.mjs');
                        await executeAction(page, action, ctx);
                    }
                    for (const step of task.scenario.steps) {
                        await executeScenarioStep(page, step, ctx);
                        if (!step.capture) continue;
                        if (await page.getByRole('heading', { name: 'Không tìm thấy trang hoặc bạn không có quyền truy cập.' }).isVisible().catch(() => false)) {
                            throw new CaptureError('403', 'route-unavailable-or-forbidden');
                        }
                        const matchedTodo = todoByStep.get(step.stepIndex);
                        const filename = step.file ?? matchedTodo?.file ?? defaultStepFilename(task.articleId, step.stepIndex, preferredExt);
                        const image = await optimizeAndWriteImage(page, encoder, filename, directory);
                        if (filename === task.file || !capturedSteps.length) row.file = image.file;
                        capturedSteps.push({ stepIndex: step.stepIndex, ...image, status: 'ok' });
                    }
                    if (recordVideo) {
                        await page.waitForTimeout(Math.round(task.scenario.resultHoldMs * BRANDED_SPEED));
                        await playBrandCard(page, outroHtml(), OUTRO_MS);
                    }
                    row.status = 'ok';
                    row.reason = 'scenario';
                    row.capturedSteps = capturedSteps;
                } else {
                    const target = new URL(task.route, base);
                    checkHttp((await page.goto(target.href, { waitUntil: 'domcontentloaded' }))?.status());
                    await settlePage(page, { timeout });
                    const err403 = apiErrors.find(e => e.status === 403);
                    if (err403) checkHttp(403);
                    if (!isLoginPage && apiErrors.length) checkHttp(apiErrors[0].status);
                    if (await page.getByRole('heading', { name: 'Không tìm thấy trang hoặc bạn không có quyền truy cập.' }).isVisible().catch(() => false)) {
                        throw new CaptureError('403', 'route-unavailable-or-forbidden');
                    }
                    if (!isLoginPage && page.url() !== target.href) throw new CaptureError('error', 'unexpected-redirect');
                    const image = await optimizeAndWriteImage(page, encoder, task.file, directory);
                    row.file = image.file;
                    capturedSteps.push({ stepIndex: task.todos?.[0]?.stepIndex ?? 0, ...image, status: 'ok' });
                    row.status = 'ok';
                    row.reason = isLoginPage ? undefined : 'page-only';
                    row.capturedSteps = capturedSteps;
                }
            } catch (error) {
                Object.assign(row, failure(error));
                if (capturedSteps.length) row.capturedSteps = capturedSteps;
                failed = true;
            } finally {
                // Trả dữ liệu demo về như cũ sau khi quay (chạy ngầm, không thao tác giao diện) — cả khi kịch bản lỗi.
                if (task.scenario?.teardown && scenarioCtx) {
                    await task.scenario.teardown({ page, ctx: scenarioCtx }).catch(error => {
                        row.teardownError = String(error?.message ?? error);
                    });
                }
                page.off('response', onResponse);
                await context.close().catch(() => { failed = true; });
                await encoderContext?.close().catch(() => {});
            }

            if (videoHandle && row.status === 'ok') {
                const rawPath = await videoHandle.path().catch(() => null);
                if (rawPath && existsSync(rawPath)) {
                    const outVideoPath = join(mediaRoot, task.articleId, 'video.webm');
                    let videoResult = null;
                    if (task.scenario) {
                        if (fullFfmpeg === undefined) fullFfmpeg = findFullFfmpeg();
                        if (fullFfmpeg && !musicPath) {
                            musicPath = await writeBackgroundMusic(join(tmpVideoRoot, 'bgm.wav'), 120);
                        }
                        videoResult = await finalizeBrandedVideo(rawPath, outVideoPath, { musicPath, ffmpegBin: fullFfmpeg });
                        if (!videoResult) console.warn(`${task.articleId}: thiếu ffmpeg đầy đủ (libopus/vp9) — video không có nhạc, không tăng tốc.`);
                    }
                    if (!videoResult) videoResult = await finalizeVideo(rawPath, outVideoPath, {
                        // Có thương hiệu: giữ tốc độ thật để người xem theo kịp con trỏ; chỉ tua khi quá 60s.
                        maxSeconds: task.scenario ? MAX_BRANDED_VIDEO_SECONDS : (task.scenario?.maxVideoSeconds ?? 30),
                    });
                    const vStat = await stat(outVideoPath).catch(() => null);
                    row.video = {
                        path: `.agent/tmp/kh-media/${task.articleId}/video.webm`,
                        duration: videoResult.duration,
                        originalDuration: videoResult.originalDuration,
                        speed: videoResult.speed,
                        bytes: vStat?.size ?? null,
                        warning: videoResult.warning,
                    };
                }
            }
            row.elapsedMs = Date.now() - startedAt;
            console.log(`[${index + 1}/${tasks.length}] ${task.articleId}: ${row.status} (${capturedSteps.length} ảnh${row.video ? `, video ${row.video.duration}s` : ''})`);
        }
    } catch (error) {
        failed = true;
        for (const row of report) {
            if (!row.status) Object.assign(row, failure(error), { stage });
        }
        console.error(`Không hoàn thành bước ${stage}:`, error?.message ?? error);
    } finally {
        await browser?.close().catch(() => { failed = true; });
        await rm(tmpVideoRoot, { recursive: true, force: true }).catch(() => {});
        const mergedReport = await mergeReportRows(report);
        await writeFile(reportPath, JSON.stringify(mergedReport, null, 2) + '\n');
        console.log(`Ảnh: ${report.filter(row => row.status === 'ok').length} bài thành công, ${report.filter(row => row.status === 'skip').length} bỏ qua.`);
        if (failed) process.exitCode = 1;
    }
}

if (isCli) {
    try {
        await run();
    } catch (error) {
        console.error('Không thể tạo manifest hoặc ghi báo cáo chụp ảnh:', error?.message ?? error);
        process.exitCode = 1;
    }
}
