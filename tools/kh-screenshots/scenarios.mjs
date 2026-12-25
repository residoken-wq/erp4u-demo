import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { MAX_VIDEO_SECONDS } from './video.mjs';
import { boxCenter } from './cursor-overlay.mjs';

export const ALLOWED_ACTION_TYPES = new Set([
    'goto',
    'click',
    'fill',
    'press',
    'select',
    'date',
    'wait',
    'expect',
    'hover',
    'scroll',
    'custom',
]);

/** CSS làm mờ thanh menu bên trái trước khi chụp (không lộ cấu trúc menu). */
export const SIDEBAR_BLUR_CSS = '.ant-layout-sider { filter: blur(5px) !important; }';

const FILENAME_RE = /^[a-z0-9][a-z0-9-]*\.(png|webp)$/i;
const LOCATOR_KEYS = ['role', 'text', 'label', 'placeholder', 'title'];
const FORBIDDEN_KEYS = ['selector', 'css', 'xpath'];

function validateLocatorSpec(action, contextLabel) {
    for (const key of FORBIDDEN_KEYS) {
        if (key in action) {
            throw new Error(`${contextLabel}: không dùng selector CSS/XPath (${key}); ưu tiên role/text/label.`);
        }
    }
    const hasLocator = LOCATOR_KEYS.some(k => action[k] !== undefined);
    if (!hasLocator) {
        throw new Error(`${contextLabel}: thiếu bộ định vị (role/text/label/placeholder/title).`);
    }
    if (action.role !== undefined && typeof action.role !== 'string') {
        throw new Error(`${contextLabel}: role phải là chuỗi.`);
    }
}

/**
 * Parse and validate a scenario definition for one Knowledge Hub article.
 */
export function parseScenario(articleId, raw) {
    if (!articleId || typeof articleId !== 'string') {
        throw new Error('Mã bài viết (articleId) không hợp lệ.');
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`Kịch bản ${articleId} phải là object.`);
    }
    const maxVideoSeconds = raw.maxVideoSeconds ?? MAX_VIDEO_SECONDS;
    if (!Number.isFinite(maxVideoSeconds) || maxVideoSeconds <= 0 || maxVideoSeconds > MAX_VIDEO_SECONDS) {
        throw new Error(`Kịch bản ${articleId}: maxVideoSeconds phải <= ${MAX_VIDEO_SECONDS}s.`);
    }
    if (!Array.isArray(raw.steps) || raw.steps.length === 0) {
        throw new Error(`Kịch bản ${articleId} phải có ít nhất 1 bước trong steps.`);
    }

    const resultHoldMs = raw.resultHoldMs ?? 2500;
    if (!Number.isSafeInteger(resultHoldMs) || resultHoldMs < 0 || resultHoldMs > 2_147_483_647) {
        throw new Error(`Kịch bản ${articleId}: resultHoldMs không hợp lệ.`);
    }
    if (raw.result !== undefined && (typeof raw.result !== 'string' || !raw.result.trim())) {
        throw new Error(`Kịch bản ${articleId}: result cần mô tả kết quả.`);
    }
    const seenStepIndices = new Set();
    const steps = raw.steps.map((step, idx) => {
        const stepLabel = `${articleId} step[${idx}]`;
        if (!step || typeof step !== 'object' || Array.isArray(step)) {
            throw new Error(`${stepLabel} phải là object.`);
        }
        const stepIndex = step.stepIndex ?? idx;
        if (!Number.isInteger(stepIndex) || stepIndex < 0) {
            throw new Error(`${stepLabel}: stepIndex phải là số nguyên >= 0.`);
        }
        if (seenStepIndices.has(stepIndex)) {
            throw new Error(`${stepLabel}: trùng stepIndex ${stepIndex}.`);
        }
        seenStepIndices.add(stepIndex);

        if (step.file !== undefined && !FILENAME_RE.test(String(step.file))) {
            throw new Error(`${stepLabel}: tên file ảnh không hợp lệ (${step.file}).`);
        }
        const actions = step.actions ?? [];
        if (!Array.isArray(actions)) {
            throw new Error(`${stepLabel}: actions phải là mảng.`);
        }
        for (const [aIdx, action] of actions.entries()) {
            const actionLabel = `${stepLabel} action[${aIdx}]`;
            if (!action || typeof action !== 'object' || Array.isArray(action)) {
                throw new Error(`${actionLabel} phải là object.`);
            }
            if (!ALLOWED_ACTION_TYPES.has(action.type)) {
                throw new Error(`${actionLabel}: loại thao tác không hỗ trợ (${action.type}).`);
            }
            if (action.type === 'goto') {
                if (typeof action.path !== 'string' || !action.path.startsWith('/')) {
                    throw new Error(`${actionLabel}: goto cần path bắt đầu bằng "/".`);
                }
            } else if (action.type === 'custom') {
                if (typeof action.fn !== 'function') {
                    throw new Error(`${actionLabel}: custom cần hàm fn.`);
                }
            } else if (action.type === 'wait') {
                if (action.ms === undefined && !LOCATOR_KEYS.some(k => action[k] !== undefined)) {
                    throw new Error(`${actionLabel}: wait cần ms hoặc role/text.`);
                }
            } else if (action.type === 'scroll') {
                // optional direction or target
            } else if (action.type === 'press') {
                if (!action.key) throw new Error(`${actionLabel}: press cần key.`);
                if (LOCATOR_KEYS.some(k => action[k] !== undefined)) {
                    validateLocatorSpec(action, actionLabel);
                }
            } else {
                validateLocatorSpec(action, actionLabel);
                if ((action.type === 'fill' || action.type === 'date') && action.value === undefined) {
                    throw new Error(`${actionLabel}: ${action.type} cần value.`);
                }
                if (action.type === 'select' && action.option === undefined) {
                    throw new Error(`${actionLabel}: select cần option.`);
                }
            }
        }
        return {
            stepIndex,
            file: step.file,
            actions,
            capture: step.capture !== false,
            settleMs: step.settleMs ?? 300,
        };
    });

    return {
        articleId,
        route: raw.route,
        role: raw.role,
        requiresLogin: raw.requiresLogin !== false,
        maxVideoSeconds,
        result: raw.result,
        resultHoldMs,
        allowSameOriginWrite: raw.allowSameOriginWrite === true,
        allowedConfigKeys: Array.isArray(raw.allowedConfigKeys) ? raw.allowedConfigKeys : [],
        warnings: steps.some(step => step.actions.some(a => a.type === 'expect')) ? [] : ['video-no-result'],
        setup: Array.isArray(raw.setup) ? raw.setup : [],
        teardown: typeof raw.teardown === 'function' ? raw.teardown : null,
        steps,
    };
}

export function validateScenarios(rawMap) {
    if (!rawMap || typeof rawMap !== 'object') {
        throw new Error('File kịch bản phải export object map theo mã bài viết.');
    }
    const result = new Map();
    for (const [articleId, raw] of Object.entries(rawMap)) {
        result.set(articleId, parseScenario(articleId, raw));
    }
    return result;
}

export async function loadScenarios(filePath) {
    const mod = await import(pathToFileURL(resolve(filePath)).href);
    const rawMap = mod.default ?? mod.scenarios ?? mod;
    return validateScenarios(rawMap);
}

function getScope(page, within) {
    if (!within) return page;
    if (within === 'dialog') return page.getByRole('dialog').last();
    if (within === 'main') return page.getByRole('main').last();
    if (within === 'table') return page.getByRole('table').last();
    if (typeof within === 'object') {
        if (within.rowText !== undefined) {
            return page.getByRole('row', { name: within.rowText }).first();
        }
        if (within.role !== undefined) {
            return page.getByRole(within.role, { name: within.name, exact: within.exact }).last();
        }
    }
    return page;
}

export function resolveLocator(page, spec) {
    const scope = getScope(page, spec.within);
    let locator;
    if (spec.role !== undefined) {
        locator = scope.getByRole(spec.role, { name: spec.name, exact: spec.exact });
    } else if (spec.label !== undefined) {
        locator = scope.getByLabel(spec.label, { exact: spec.exact });
    } else if (spec.placeholder !== undefined) {
        locator = scope.getByPlaceholder(spec.placeholder, { exact: spec.exact });
    } else if (spec.title !== undefined) {
        locator = scope.getByTitle(spec.title, { exact: spec.exact });
    } else if (spec.text !== undefined) {
        locator = scope.getByText(spec.text, { exact: spec.exact });
    } else {
        throw new Error('Không có bộ định vị hợp lệ.');
    }
    if (spec.last) return locator.last();
    if (Number.isInteger(spec.nth)) return locator.nth(spec.nth);
    return locator.first();
}

export async function settlePage(page, { timeout = 20_000, pauseMs = 300 } = {}) {
    await page.waitForLoadState('domcontentloaded', { timeout });
    await page.waitForLoadState('networkidle', { timeout: 2_500 }).catch(() => {});
    await page.locator('.ant-spin-spinning:visible').first().waitFor({ state: 'hidden', timeout }).catch(() => {});
    if (pauseMs > 0) await page.waitForTimeout(pauseMs);
}

async function pointAt(page, loc, timeout) {
    await loc.scrollIntoViewIfNeeded({ timeout });
    const box = await loc.boundingBox({ timeout });
    if (!box) return;
    const { x, y } = boxCenter(box);
    await page.mouse.move(x, y, { steps: 15 });
    await page.waitForTimeout(300);
}

export async function executeAction(page, action, ctx) {
    const timeout = ctx.timeout ?? 20_000;
    switch (action.type) {
        case 'goto': {
            const target = new URL(action.path, ctx.base).href;
            const resp = await page.goto(target, { waitUntil: 'domcontentloaded', timeout });
            if (resp && resp.status() >= 400) {
                throw new Error(`HTTP ${resp.status()} tại ${action.path}`);
            }
            await settlePage(page, { timeout });
            break;
        }
        case 'click': {
            const loc = resolveLocator(page, action);
            if (action.optional) {
                const visible = await loc.isVisible().catch(() => false);
                if (!visible) break;
            } else {
                await loc.waitFor({ state: 'visible', timeout });
            }
            if (ctx.recordVideo) await pointAt(page, loc, timeout);
            else await loc.scrollIntoViewIfNeeded().catch(() => {});
            await loc.click({ timeout, force: Boolean(action.force) });
            break;
        }
        case 'fill': {
            const loc = resolveLocator(page, action);
            await loc.waitFor({ state: 'visible', timeout });
            if (ctx.recordVideo) {
                await pointAt(page, loc, timeout);
                await loc.click({ timeout });
                await loc.fill('', { timeout });
                await loc.pressSequentially(String(action.value), { delay: 40, timeout });
            } else {
                await loc.scrollIntoViewIfNeeded().catch(() => {});
                await loc.fill(String(action.value), { timeout });
            }
            break;
        }
        case 'press': {
            if (LOCATOR_KEYS.some(k => action[k] !== undefined)) {
                const loc = resolveLocator(page, action);
                await loc.press(action.key, { timeout });
            } else {
                await page.keyboard.press(action.key);
            }
            break;
        }
        case 'select': {
            const loc = resolveLocator(page, action);
            await loc.waitFor({ state: 'visible', timeout });
            if (ctx.recordVideo) await pointAt(page, loc, timeout);
            else await loc.scrollIntoViewIfNeeded().catch(() => {});
            await loc.click({ timeout });
            if (action.search !== undefined) {
                await page.keyboard.type(String(action.search), { delay: 20 });
                await page.waitForTimeout(300);
            }
            const dropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last();
            await dropdown.waitFor({ state: 'visible', timeout });
            const optItem = dropdown.locator('.ant-select-item-option').filter({ hasText: action.option }).first();
            const hasOpt = await optItem.count().catch(() => 0);
            const opt = hasOpt ? optItem : dropdown.getByText(action.option, { exact: action.exact }).first();
            await opt.waitFor({ state: 'visible', timeout });
            if (ctx.recordVideo) await pointAt(page, opt, timeout);
            await opt.click({ timeout });
            break;
        }
        case 'date': {
            const loc = resolveLocator(page, action);
            await loc.waitFor({ state: 'visible', timeout });
            if (ctx.recordVideo) await pointAt(page, loc, timeout);
            await loc.click({ timeout });
            await loc.fill(String(action.value), { timeout });
            await loc.press('Enter');
            break;
        }
        case 'expect': {
            await resolveLocator(page, action).waitFor({ state: 'visible', timeout });
            break;
        }
        case 'wait': {
            if (action.ms) await page.waitForTimeout(action.ms);
            if (LOCATOR_KEYS.some(k => action[k] !== undefined)) {
                const loc = resolveLocator(page, action);
                await loc.waitFor({ state: action.state ?? 'visible', timeout });
            }
            break;
        }
        case 'hover': {
            const loc = resolveLocator(page, action);
            await loc.waitFor({ state: 'visible', timeout });
            if (ctx.recordVideo) await pointAt(page, loc, timeout);
            await loc.hover({ timeout });
            break;
        }
        case 'scroll': {
            if (LOCATOR_KEYS.some(k => action[k] !== undefined)) {
                const loc = resolveLocator(page, action);
                await loc.scrollIntoViewIfNeeded();
            } else {
                const dy = action.direction === 'up' ? -400 : 400;
                await page.mouse.wheel(0, dy);
            }
            break;
        }
        case 'custom': {
            await action.fn({ page, ctx, resolveLocator: spec => resolveLocator(page, spec), settle: () => settlePage(page, { timeout }) });
            break;
        }
    }
}

export async function executeScenarioStep(page, step, ctx) {
    for (const action of step.actions) {
        await executeAction(page, action, ctx);
    }
    await settlePage(page, { timeout: ctx.timeout ?? 20_000, pauseMs: step.settleMs ?? 300 });
}
