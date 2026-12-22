import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEMO_ROLES, loginWithDemoButton, resolveChromiumExecutable } from './roles.mjs';

export const root = fileURLToPath(new URL('../../', import.meta.url));
export const DEFAULT_BASE_URL = 'https://erp4u-demo.conix.cloud';
export const DEFAULT_APP_TSX = resolve(root, 'frontend/src/App.tsx');
export const DEFAULT_OUT_DIR = resolve(root, '.agent/tmp/DEMO-SMOKE1');

const EXCLUDED_ROUTE_PREFIX_RE = /^\/(?:portal|login|public)(?:\/|$)/i;
const IGNORED_CONSOLE_HTTP_RE = /Failed to load resource: the server responded with a status of (?:401|403)\b/i;

const ROLE_ALIAS_MAP = new Map([
    ['admin', DEMO_ROLES.ADMIN],
    ['quản trị', DEMO_ROLES.ADMIN],
    ['quản trị viên', DEMO_ROLES.ADMIN],
    ['kinh doanh', DEMO_ROLES.SALES],
    ['bán hàng', DEMO_ROLES.SALES],
    ['sales', DEMO_ROLES.SALES],
    ['kho', DEMO_ROLES.WAREHOUSE],
    ['quản lý kho', DEMO_ROLES.WAREHOUSE],
    ['thủ kho', DEMO_ROLES.WAREHOUSE],
    ['kế toán', DEMO_ROLES.ACCOUNTANT],
    ['kế toán trưởng', DEMO_ROLES.ACCOUNTANT],
    ['nhân sự', DEMO_ROLES.HR],
    ['hr', DEMO_ROLES.HR],
]);

export const SEVERITY_RANK = Object.freeze({
    critical: 4,
    high: 3,
    medium: 2,
    low: 1,
    info: 0,
    ignore: -1,
});

const KIND_SUB_RANK = Object.freeze({
    'navigation-error': 5,
    'blank-page': 4,
    'error-screen': 3,
    pageerror: 2,
    'api-5xx': 3,
    'api-4xx': 2,
    'console-error': 1,
});

/**
 * Strip query string and hash fragment from a URL.
 */
export function stripQueryString(rawUrl) {
    const text = String(rawUrl ?? '').trim();
    if (!text) return '';
    try {
        const parsed = new URL(text);
        return `${parsed.origin}${parsed.pathname}`;
    } catch {
        return text.split(/[?#]/, 1)[0];
    }
}

/**
 * Check whether a smoke route path is concrete and non-excluded.
 */
export function isIncludedSmokeRoute(routePath) {
    const path = String(routePath ?? '').trim();
    if (!path || !path.startsWith('/')) return false;
    if (path.includes(':') || path.includes('*')) return false;
    if (EXCLUDED_ROUTE_PREFIX_RE.test(path)) return false;
    return true;
}

/**
 * Extract concrete non-excluded <Route path="..."> values from App.tsx source
 * and append optional comma-separated extra routes from SMOKE_ROUTES.
 */
export function extractSmokeRoutesFromSource(appSourceText, extraRoutesRaw = '') {
    const seen = new Set();
    const routes = [];
    const routeTagRe = /<Route\b[^>]*\bpath\s*=\s*(?:"([^"]+)"|'([^']+)')/g;

    for (const match of String(appSourceText ?? '').matchAll(routeTagRe)) {
        const candidate = (match[1] ?? match[2] ?? '').trim();
        if (!isIncludedSmokeRoute(candidate) || seen.has(candidate)) continue;
        seen.add(candidate);
        routes.push(candidate);
    }

    for (const rawItem of String(extraRoutesRaw ?? '').split(',')) {
        const trimmed = rawItem.trim();
        if (!trimmed) continue;
        const normalized = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
        if (!isIncludedSmokeRoute(normalized) || seen.has(normalized)) continue;
        seen.add(normalized);
        routes.push(normalized);
    }

    return routes;
}

/**
 * Parse and normalize SMOKE_ROLES into demo modal role labels.
 */
export function normalizeSmokeRoles(rawRoles = DEMO_ROLES.ADMIN) {
    const input = String(rawRoles ?? '').trim();
    const tokens = (input || DEMO_ROLES.ADMIN)
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);

    const seen = new Set();
    const result = [];
    for (const token of tokens) {
        const mapped = ROLE_ALIAS_MAP.get(token.toLowerCase()) ?? token;
        if (!seen.has(mapped)) {
            seen.add(mapped);
            result.push(mapped);
        }
    }
    return result.length > 0 ? result : [DEMO_ROLES.ADMIN];
}

/**
 * Read-only guard for `/api/**`: allow GET/HEAD/OPTIONS and POST login/refresh only.
 */
export function shouldAllowApiRequest(method, urlOrPath) {
    const upper = String(method ?? 'GET').toUpperCase();
    if (upper === 'GET' || upper === 'HEAD' || upper === 'OPTIONS') return true;
    let pathname = String(urlOrPath ?? '');
    try {
        pathname = new URL(pathname, DEFAULT_BASE_URL).pathname;
    } catch {
        pathname = pathname.split(/[?#]/, 1)[0];
    }
    if (upper === 'POST' && (pathname === '/api/auth/login' || pathname === '/api/auth/refresh')) {
        return true;
    }
    return false;
}

/**
 * Ignore browser-emitted console resource errors for excluded 401/403 API statuses.
 */
export function isIgnoredConsoleError(text) {
    return IGNORED_CONSOLE_HTTP_RE.test(String(text ?? ''));
}

/**
 * Classify an HTTP API response observed while visiting a route.
 */
export function classifyApiResponse({ status, role = DEMO_ROLES.ADMIN, url = '' }) {
    const code = Number(status);
    const apiUrl = stripQueryString(url);
    const isAdmin = String(role ?? '').trim().toLowerCase() === 'admin';

    if (code >= 500) {
        return {
            kind: 'api-5xx',
            severity: 'high',
            rank: SEVERITY_RANK.high,
            isError: true,
            isReference403: false,
            apiUrl,
            status: code,
        };
    }
    if (code === 401) {
        return {
            kind: 'api-401',
            severity: 'ignore',
            rank: SEVERITY_RANK.ignore,
            isError: false,
            isReference403: false,
            apiUrl,
            status: code,
        };
    }
    if (code === 403) {
        if (isAdmin) {
            return {
                kind: 'api-403-admin',
                severity: 'ignore',
                rank: SEVERITY_RANK.ignore,
                isError: false,
                isReference403: false,
                apiUrl,
                status: code,
            };
        }
        return {
            kind: 'api-403-non-admin',
            severity: 'info',
            rank: SEVERITY_RANK.info,
            isError: false,
            isReference403: true,
            apiUrl,
            status: code,
        };
    }
    if (code >= 400 && code < 500) {
        return {
            kind: 'api-4xx',
            severity: 'medium',
            rank: SEVERITY_RANK.medium,
            isError: true,
            isReference403: false,
            apiUrl,
            status: code,
        };
    }
    return {
        kind: 'ok',
        severity: 'info',
        rank: SEVERITY_RANK.info,
        isError: false,
        isReference403: false,
        apiUrl,
        status: code,
    };
}

/**
 * Classify non-API page findings (blank-page, error-screen, pageerror, console-error, navigation-error).
 */
export function classifyPageIssue({ kind, message = '', status = null, url = '' }) {
    const apiUrl = url ? stripQueryString(url) : '';
    switch (kind) {
        case 'blank-page':
            return {
                kind,
                severity: 'critical',
                rank: SEVERITY_RANK.critical,
                isError: true,
                summary: message || 'Trang trắng (vùng nội dung chính không có chữ)',
                apiUrl,
                status,
            };
        case 'error-screen':
            return {
                kind,
                severity: 'critical',
                rank: SEVERITY_RANK.critical,
                isError: true,
                summary: message || 'Hiện màn hình "Đã xảy ra lỗi"',
                apiUrl,
                status,
            };
        case 'pageerror':
            return {
                kind,
                severity: 'critical',
                rank: SEVERITY_RANK.critical,
                isError: true,
                summary: `pageerror: ${truncateText(message, 180)}`,
                apiUrl,
                status,
            };
        case 'navigation-error':
            return {
                kind,
                severity: 'critical',
                rank: SEVERITY_RANK.critical,
                isError: true,
                summary: message || `Lỗi điều hướng${status ? ` (HTTP ${status})` : ''}`,
                apiUrl,
                status,
            };
        case 'console-error':
            return {
                kind,
                severity: 'medium',
                rank: SEVERITY_RANK.medium,
                isError: true,
                summary: `console.error: ${truncateText(message, 180)}`,
                apiUrl,
                status,
            };
        default:
            return {
                kind: String(kind || 'unknown'),
                severity: 'low',
                rank: SEVERITY_RANK.low,
                isError: true,
                summary: truncateText(message, 180) || String(kind || 'Lỗi không xác định'),
                apiUrl,
                status,
            };
    }
}

/**
 * Sort error findings from heaviest to lightest.
 */
export function sortFindingsBySeverity(findings) {
    return [...findings].sort((a, b) => {
        const rankDiff = (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0);
        if (rankDiff !== 0) return rankDiff;
        const subDiff = (KIND_SUB_RANK[b.kind] ?? 0) - (KIND_SUB_RANK[a.kind] ?? 0);
        if (subDiff !== 0) return subDiff;
        const statusDiff = (Number(b.status) || 0) - (Number(a.status) || 0);
        if (statusDiff !== 0) return statusDiff;
        return String(a.route ?? '').localeCompare(String(b.route ?? ''))
            || String(a.role ?? '').localeCompare(String(b.role ?? ''));
    });
}

function truncateText(text, maxLen = 180) {
    const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
    if (clean.length <= maxLen) return clean;
    return `${clean.slice(0, maxLen - 3)}...`;
}

function escapeMdCell(value) {
    return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

/**
 * Build markdown summary + findings table for report.md.
 */
export function buildMarkdownReport(report) {
    const lines = [
        '# Báo cáo Smoke Test Màn hình Demo',
        '',
        `- Thời gian: ${report.generatedAt}`,
        `- Base URL: ${report.baseUrl}`,
        `- Vai trò: ${report.roles.join(', ')}`,
        `- Số route: ${report.totalRoutes} | Tổng lượt kiểm tra (route × vai trò): ${report.totalChecks}`,
        `- Tổng lỗi: **${report.summary.totalErrors}** (critical: ${report.summary.bySeverity.critical}, high: ${report.summary.bySeverity.high}, medium: ${report.summary.bySeverity.medium}, low: ${report.summary.bySeverity.low})`,
        `- Dữ liệu tham khảo 403 (không phải Admin): ${report.summary.reference403Count}`,
        '',
        '## Danh sách lỗi',
        '',
        '| Vai trò | Route | Mức độ | Mô tả ngắn | URL API lỗi |',
        '| --- | --- | --- | --- | --- |',
    ];

    if (report.findings.length === 0) {
        lines.push('| - | - | - | Không phát hiện lỗi | - |');
    } else {
        for (const item of report.findings) {
            lines.push(
                `| ${escapeMdCell(item.role)} | ${escapeMdCell(item.route)} | ${escapeMdCell(item.severity)} | ${escapeMdCell(item.summary)} | ${escapeMdCell(item.apiUrl || '-')} |`,
            );
        }
    }

    lines.push('', '## Tham khảo 403 (vai trò không phải Admin — không tính lỗi)', '');
    lines.push('| Vai trò | Route | Mã | URL API |');
    lines.push('| --- | --- | --- | --- |');
    if (report.reference403.length === 0) {
        lines.push('| - | - | - | Không có |');
    } else {
        for (const item of report.reference403) {
            lines.push(
                `| ${escapeMdCell(item.role)} | ${escapeMdCell(item.route)} | ${item.status} | ${escapeMdCell(item.apiUrl)} |`,
            );
        }
    }
    lines.push('');
    return lines.join('\n');
}

function summarizeSeverityCounts(findings) {
    const counts = { critical: 0, high: 0, medium: 0, low: 0 };
    for (const f of findings) {
        if (f.severity in counts) counts[f.severity] += 1;
    }
    return counts;
}

export async function runSmoke({
    baseUrl = process.env.SMOKE_BASE_URL ?? DEFAULT_BASE_URL,
    rolesRaw = process.env.SMOKE_ROLES ?? DEMO_ROLES.ADMIN,
    extraRoutesRaw = process.env.SMOKE_ROUTES ?? '',
    appTsxPath = DEFAULT_APP_TSX,
    outDir = process.env.SMOKE_OUT_DIR ?? DEFAULT_OUT_DIR,
    waitMs = Number(process.env.SMOKE_WAIT_MS ?? 4000),
    timeoutMs = Number(process.env.SMOKE_TIMEOUT_MS ?? 25000),
} = {}) {
    const base = new URL(baseUrl);
    if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) {
        throw new Error(`SMOKE_BASE_URL không hợp lệ: ${baseUrl}`);
    }

    const appSource = await readFile(appTsxPath, 'utf8');
    const routes = extractSmokeRoutesFromSource(appSource, extraRoutesRaw);
    const roles = normalizeSmokeRoles(rolesRaw);

    delete process.env.DEBUG;
    delete process.env.PWDEBUG;
    const { chromium } = await import('playwright');
    const executablePath = resolveChromiumExecutable(chromium.executablePath());

    const browser = await chromium.launch({
        timeout: timeoutMs,
        ...(executablePath ? { executablePath } : {}),
    });

    const rawFindings = [];
    const raw403s = [];
    const checks = [];

    try {
        for (const role of roles) {
            const context = await browser.newContext({
                viewport: { width: 1440, height: 900 },
                locale: 'vi-VN',
                colorScheme: 'light',
                serviceWorkers: 'block',
            });
            const page = await context.newPage();
            page.setDefaultTimeout(timeoutMs);
            page.setDefaultNavigationTimeout(timeoutMs);

            let activeCollector = null;

            await page.route('**/api/**', async route => {
                const req = route.request();
                const method = req.method();
                const url = req.url();
                if (shouldAllowApiRequest(method, url)) {
                    await route.continue();
                    return;
                }
                if (activeCollector) {
                    activeCollector.blockedMutations.push(`${method} ${stripQueryString(url)}`);
                }
                await route.abort();
            });

            page.on('response', response => {
                if (!activeCollector) return;
                const url = response.url();
                let pathname = '';
                try {
                    pathname = new URL(url).pathname;
                } catch {
                    return;
                }
                if (!pathname.startsWith('/api/')) return;
                const classified = classifyApiResponse({
                    status: response.status(),
                    role: activeCollector.role,
                    url,
                });
                if (classified.isError) {
                    const key = `${classified.kind}|${classified.status}|${classified.apiUrl}`;
                    if (!activeCollector.apiSeen.has(key)) {
                        activeCollector.apiSeen.add(key);
                        activeCollector.findings.push({
                            role: activeCollector.role,
                            route: activeCollector.route,
                            kind: classified.kind,
                            severity: classified.severity,
                            summary: `API HTTP ${classified.status}`,
                            apiUrl: classified.apiUrl,
                            status: classified.status,
                        });
                    }
                } else if (classified.isReference403) {
                    const key = `${classified.status}|${classified.apiUrl}`;
                    if (!activeCollector.ref403Seen.has(key)) {
                        activeCollector.ref403Seen.add(key);
                        activeCollector.reference403.push({
                            role: activeCollector.role,
                            route: activeCollector.route,
                            status: classified.status,
                            apiUrl: classified.apiUrl,
                        });
                    }
                }
            });

            page.on('pageerror', err => {
                if (!activeCollector) return;
                const msg = truncateText(err?.message || String(err), 180);
                const key = `pageerror|${msg}`;
                if (!activeCollector.errSeen.has(key)) {
                    activeCollector.errSeen.add(key);
                    const classified = classifyPageIssue({ kind: 'pageerror', message: msg });
                    activeCollector.findings.push({
                        role: activeCollector.role,
                        route: activeCollector.route,
                        kind: classified.kind,
                        severity: classified.severity,
                        summary: classified.summary,
                        apiUrl: '',
                        status: null,
                    });
                }
            });

            page.on('console', msg => {
                if (!activeCollector || msg.type() !== 'error') return;
                const text = truncateText(msg.text(), 180);
                if (!text || isIgnoredConsoleError(text)) return;
                const locUrl = stripQueryString(msg.location()?.url ?? '');
                const key = `console-error|${text}`;
                if (!activeCollector.errSeen.has(key)) {
                    activeCollector.errSeen.add(key);
                    const classified = classifyPageIssue({
                        kind: 'console-error',
                        message: text,
                        url: locUrl.includes('/api/') ? locUrl : '',
                    });
                    activeCollector.findings.push({
                        role: activeCollector.role,
                        route: activeCollector.route,
                        kind: classified.kind,
                        severity: classified.severity,
                        summary: classified.summary,
                        apiUrl: classified.apiUrl,
                        status: null,
                    });
                }
            });

            try {
                console.log(`[smoke] Đăng nhập demo với vai trò "${role}"...`);
                await loginWithDemoButton(page, base, role, { timeout: timeoutMs });
                await page.waitForTimeout(500);

                for (let idx = 0; idx < routes.length; idx++) {
                    const routePath = routes[idx];
                    // If a prior 401 caused frontend api interceptor to bounce to /login, re-login first.
                    try {
                        if (new URL(page.url()).pathname === '/login') {
                            await loginWithDemoButton(page, base, role, { timeout: timeoutMs });
                            await page.waitForTimeout(400);
                        }
                    } catch {
                        // ignore URL check error
                    }

                    const collector = {
                        role,
                        route: routePath,
                        findings: [],
                        reference403: [],
                        blockedMutations: [],
                        apiSeen: new Set(),
                        ref403Seen: new Set(),
                        errSeen: new Set(),
                    };
                    activeCollector = collector;

                    const targetUrl = new URL(routePath, base).href;
                    try {
                        const navResp = await page.goto(targetUrl, {
                            waitUntil: 'domcontentloaded',
                            timeout: timeoutMs,
                        });
                        if (navResp && navResp.status() >= 500) {
                            const navIssue = classifyPageIssue({
                                kind: 'navigation-error',
                                status: navResp.status(),
                                message: `HTTP ${navResp.status()} khi tải route`,
                                url: targetUrl,
                            });
                            collector.findings.push({
                                role,
                                route: routePath,
                                kind: navIssue.kind,
                                severity: navIssue.severity,
                                summary: navIssue.summary,
                                apiUrl: navIssue.apiUrl,
                                status: navIssue.status,
                            });
                        }

                        await page.waitForTimeout(waitMs);

                        const domState = await page.evaluate(() => {
                            const mainEl = document.querySelector('main.ant-layout-content, .ant-layout-content');
                            const mainText = (mainEl ? mainEl.innerText : document.body?.innerText || '').trim();
                            const bodyText = (document.body?.innerText || '').trim();
                            return {
                                isBlank: mainText.length === 0 || bodyText.length === 0,
                                hasErrorScreen: bodyText.includes('Đã xảy ra lỗi'),
                                pathname: window.location.pathname,
                            };
                        });

                        if (domState.isBlank) {
                            const blankIssue = classifyPageIssue({ kind: 'blank-page' });
                            collector.findings.push({
                                role,
                                route: routePath,
                                kind: blankIssue.kind,
                                severity: blankIssue.severity,
                                summary: blankIssue.summary,
                                apiUrl: '',
                                status: null,
                            });
                        }
                        if (domState.hasErrorScreen) {
                            const errScreen = classifyPageIssue({ kind: 'error-screen' });
                            collector.findings.push({
                                role,
                                route: routePath,
                                kind: errScreen.kind,
                                severity: errScreen.severity,
                                summary: errScreen.summary,
                                apiUrl: '',
                                status: null,
                            });
                        }
                    } catch (err) {
                        const navErr = classifyPageIssue({
                            kind: 'navigation-error',
                            message: `Lỗi điều hướng: ${truncateText(err?.message || String(err), 150)}`,
                        });
                        collector.findings.push({
                            role,
                            route: routePath,
                            kind: navErr.kind,
                            severity: navErr.severity,
                            summary: navErr.summary,
                            apiUrl: '',
                            status: null,
                        });
                    } finally {
                        activeCollector = null;
                    }

                    rawFindings.push(...collector.findings);
                    raw403s.push(...collector.reference403);
                    checks.push({
                        role,
                        route: routePath,
                        errorCount: collector.findings.length,
                        reference403Count: collector.reference403.length,
                        blockedMutations: collector.blockedMutations.length,
                    });

                    console.log(
                        `[smoke] [${role}] (${idx + 1}/${routes.length}) ${routePath} -> errors=${collector.findings.length}, ref403=${collector.reference403.length}`,
                    );
                }
            } finally {
                await context.close();
            }
        }
    } finally {
        await browser.close();
    }

    const findings = sortFindingsBySeverity(rawFindings);
    const bySeverity = summarizeSeverityCounts(findings);
    const report = {
        generatedAt: new Date().toISOString(),
        baseUrl: base.origin,
        roles,
        routes,
        totalRoutes: routes.length,
        totalChecks: checks.length,
        summary: {
            totalErrors: findings.length,
            bySeverity,
            reference403Count: raw403s.length,
        },
        findings,
        reference403: raw403s,
        checks,
    };

    await mkdir(outDir, { recursive: true });
    await writeFile(resolve(outDir, 'report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
    await writeFile(resolve(outDir, 'report.md'), buildMarkdownReport(report), 'utf8');
    return report;
}

const isCli = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
    runSmoke()
        .then(report => {
            console.log(
                `[smoke] Hoàn tất: ${report.totalChecks} lượt (${report.totalRoutes} routes × ${report.roles.length} vai trò), ${report.summary.totalErrors} lỗi, ${report.summary.reference403Count} tham khảo 403.`,
            );
        })
        .catch(err => {
            console.error('[smoke] Thất bại:', err?.message || err);
            process.exit(1);
        });
}
