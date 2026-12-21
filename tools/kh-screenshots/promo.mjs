/**
 * Dựng video giới thiệu ERP4U ≤ 120 giây (KH-PROMO-VIDEO1) trên bản demo, vai trò Admin.
 * Chỉ xem/điều hướng: mọi request ghi (POST/PUT/PATCH/DELETE) tới /api bị chặn ở mức context.
 * Chữ trên màn hình là overlay HTML (không dùng ffmpeg drawtext).
 * Chạy: node promo.mjs [--storyboard]   Đầu ra: ../../.agent/tmp/promo/erp4u-gioi-thieu.{webm,mp4}
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { BRAND, INTRO_MS, OUTRO_MS, WATERMARK_SCRIPT, introHtml, outroHtml, playBrandCard } from './branding.mjs';
import { CURSOR_SCRIPT } from './cursor-overlay.mjs';
import { writeBackgroundMusic } from './music.mjs';
import { loginWithDemoButton, resolveChromiumExecutable } from './roles.mjs';
import { BRANDED_SPEED, finalizeBrandedVideo, findFullFfmpeg, getVideoDurationSeconds } from './video.mjs';
import { PROMO_FOOTER, SEGMENTS, totalSeconds } from './promo-plan.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = resolve(HERE, '../../.agent/tmp/promo');
const BASE = process.env.KH_SHOT_BASE_URL ?? 'https://erp4u-demo.conix.cloud';
const SIZE = { width: 1440, height: 900 };

const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Overlay bền: chân trang "Dữ liệu minh hoạ" + vùng chữ, và thẻ phủ khi tải lần đầu (#kh-cover). */
function installPromoLayer(footer, cardCss) {
    if (window !== window.top) return;
    const add = () => {
        if (document.documentElement.hasAttribute('data-kh-brand') || !document.body || document.querySelector('[data-kh-promo]')) return;
        const el = document.createElement('div');
        el.setAttribute('data-kh-promo', '');
        el.setAttribute('aria-hidden', 'true');
        el.innerHTML = `<style>${cardCss}</style><div class="kh-cap" style="opacity:0"></div><div class="kh-foot">${footer}</div>`;
        document.documentElement.append(el);
    };
    // Bản demo đang lỗi cấu hình AI: ẩn mọi nút/mục gợi ý AI để video không đưa trợ lý AI vào.
    const hideAi = () => {
        const exact = /^(Hỏi AI về bài này|Chat với AI|AI Copilot sẵn sàng|AI Copilot|Trợ lý AI)$/;
        for (const node of document.querySelectorAll('button,span,a,div,li')) {
            if (node.children.length > 3 || !exact.test((node.textContent || '').replace(/\s+/g, ' ').trim())) continue;
            const host = node.closest('button,li,a') || node;
            host.style.setProperty('display', 'none', 'important');
        }
    };
    const iv = setInterval(hideAi, 250);
    window.addEventListener('pagehide', () => clearInterval(iv));
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', add);
    else add();
    new MutationObserver(add).observe(document, { childList: true, subtree: true });
}

const PROMO_CSS = `
[data-kh-promo]{position:fixed;inset:0;pointer-events:none;z-index:2147483645;font-family:'Segoe UI','Helvetica Neue',Arial,sans-serif}
.kh-cap{position:absolute;left:50%;bottom:34px;transform:translateX(-50%);max-width:1100px;padding:12px 28px;border-radius:14px;
 background:rgba(10,10,14,.88);color:#fff;font-size:27px;font-weight:600;line-height:1.35;text-align:center;border-bottom:3px solid ${BRAND.orange};transition:opacity .25s}
.kh-cap div+div{margin-top:2px;color:${BRAND.titanium};font-weight:500}
.ant-float-btn,.ant-float-btn-group{display:none!important}
.kh-foot{position:absolute;left:12px;bottom:8px;padding:2px 9px;border-radius:8px;background:rgba(255,255,255,.82);color:#4b4640;font-size:12px}
.kh-card{position:absolute;inset:0;background:${BRAND.obsidian};display:flex;flex-direction:column;align-items:center;justify-content:center;
 text-align:center;color:#fff;gap:16px;transition:opacity .4s;opacity:1}
.kh-card .l1{font-size:46px;font-weight:700;max-width:1150px;line-height:1.25}
.kh-card .l2{font-size:34px;color:${BRAND.titanium};max-width:1100px}
.kh-card .l2.url{font-size:50px;font-weight:700;color:${BRAND.amber};letter-spacing:.02em}
.kh-card .bar{width:300px;height:3px;background:linear-gradient(90deg,transparent,${BRAND.copper},${BRAND.orange},${BRAND.amber},transparent)}
`;

/** Thẻ phủ có sẵn ngay từ khung hình đầu khi mở URL có #kh-cover (khỏi lộ màn hình đang tải). */
function installCover(html) {
    if (window !== window.top || location.hash !== '#kh-cover') return;
    const put = () => {
        if (window.__khCoverDone || !document.documentElement || document.querySelector('[data-kh-cover]')) return;
        const el = document.createElement('div');
        el.setAttribute('data-kh-cover', '');
        el.style.cssText = 'position:fixed;inset:0;z-index:2147483646;pointer-events:none';
        el.innerHTML = html;
        document.documentElement.append(el);
    };
    put();
    new MutationObserver(put).observe(document, { childList: true });
}

const cardHtml = (lines, { url = false } = {}) => `<div style="position:absolute;inset:0;background:${BRAND.obsidian};display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;color:#fff;gap:18px;font-family:'Segoe UI','Helvetica Neue',Arial,sans-serif">
<div style="font-size:46px;font-weight:700;max-width:1150px;line-height:1.25">${esc(lines[0])}</div>
<div style="width:300px;height:3px;background:linear-gradient(90deg,transparent,${BRAND.copper},${BRAND.orange},${BRAND.amber},transparent)"></div>
${lines[1] ? `<div style="${url ? `font-size:52px;font-weight:700;color:${BRAND.amber};letter-spacing:.02em` : `font-size:34px;color:${BRAND.titanium}`};max-width:1100px">${esc(lines[1])}</div>` : ''}</div>`;

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function moveTo(page, x, y) {
    await page.mouse.move(x, y, { steps: 10 });
}

async function findBox(page, text) {
    const loc = page.getByText(text, { exact: false }).locator('visible=true').first();
    try {
        await loc.scrollIntoViewIfNeeded({ timeout: 1500 });
        return await loc.boundingBox({ timeout: 1500 });
    } catch { return null; }
}

async function runAction(page, action, notes, segId) {
    if (action.scroll) {
        await moveTo(page, 900, 500);
        await page.mouse.wheel(0, action.scroll);
        return;
    }
    const text = action.click ?? action.hover;
    const box = await findBox(page, text);
    if (!box) { notes.push(`${segId}: không thấy "${text}"`); return; }
    await moveTo(page, box.x + Math.min(box.width / 2, 120), box.y + box.height / 2);
    if (action.click) {
        await sleep(250);
        await page.mouse.down(); await page.mouse.up();
    }
}

async function setCaption(page, lines) {
    await page.evaluate(ls => {
        const cap = document.querySelector('.kh-cap');
        if (!cap) return;
        cap.innerHTML = ls.map(l => `<div>${l.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))}</div>`).join('');
        cap.style.opacity = '1';
    }, lines);
}


/** Chờ dữ liệu tải xong: mạng yên, hết spinner/skeleton, và chữ mốc của đoạn đã hiện. */
async function waitReady(page, seg) {
    await page.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => {});
    await page.waitForFunction(() => !document.querySelector('.ant-spin-spinning, .ant-skeleton-active'),
        null, { timeout: 8000 }).catch(() => {});
    const first = (seg?.actions ?? []).find(a => a.hover || a.click);
    if (first) {
        await page.getByText(first.hover ?? first.click, { exact: false }).locator('visible=true').first()
            .waitFor({ state: 'visible', timeout: 6000 }).catch(() => {});
    }
    await sleep(500);
}

/**
 * Mỗi trang (route) được quay trong một context riêng → một file video riêng, bắt đầu từ lúc tạo trang.
 * Đoạn đang tải đầu trang bị cắt ở hậu kỳ (mốc cắt = giờ sẵn sàng × tỉ lệ video/giờ thực + 0,35s).
 */
async function openRecorder(browser, storageState, rawDir) {
    const context = await browser.newContext({
        viewport: SIZE, locale: 'vi-VN', colorScheme: 'light', serviceWorkers: 'block', storageState,
        recordVideo: { dir: rawDir, size: SIZE },
    });
    await context.addInitScript(CURSOR_SCRIPT);
    await context.addInitScript(WATERMARK_SCRIPT);
    await context.addInitScript(`(${installPromoLayer.toString()})(${JSON.stringify(esc(PROMO_FOOTER))},${JSON.stringify(PROMO_CSS)});`);
    const problem = SEGMENTS.find(s => s.id === 'problem');
    await context.addInitScript(`(${installCover.toString()})(${JSON.stringify(cardHtml(problem.lines))});`);
    await context.route('**/api/**', route => {
        const m = route.request().method();
        return ['GET', 'HEAD', 'OPTIONS'].includes(m) ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    return { context, page, tPage: Date.now(), startWall: 0, route: null, brand: false };
}

async function closeRecorder(rec, clips) {
    const wallMs = Date.now() - rec.tPage;
    const video = rec.page.video();
    await rec.context.close();
    clips.push({ path: await video.path(), wallMs, startWall: rec.brand ? 0 : rec.startWall, brand: rec.brand });
}

export async function main() {
    mkdirSync(OUT_DIR, { recursive: true });
    const rawDir = join(OUT_DIR, 'raw');
    mkdirSync(rawDir, { recursive: true });
    const notes = [];
    const clips = [];
    const executablePath = resolveChromiumExecutable();
    const browser = await chromium.launch({ timeout: 60_000, ...(executablePath ? { executablePath } : {}) });
    try {
        // Đăng nhập (không quay) rồi lưu phiên cho các context quay video.
        const loginCtx = await browser.newContext({ viewport: SIZE, locale: 'vi-VN' });
        const loginPage = await loginCtx.newPage();
        await loginWithDemoButton(loginPage, BASE, 'Admin');
        const storageState = await loginCtx.storageState();
        await loginCtx.close();

        let rec = await openRecorder(browser, storageState, rawDir);
        rec.brand = true;
        await playBrandCard(rec.page, introHtml(), INTRO_MS);
        await closeRecorder(rec, clips);
        rec = null;

        for (const seg of SEGMENTS) {
            const D = seg.secs * BRANDED_SPEED * 1000;
            let start = Date.now();
            let pre = 0;
            if (seg.kind === 'cta') {
                await rec.page.evaluate(({ html }) => {
                    const el = document.createElement('div');
                    el.style.cssText = 'position:fixed;inset:0;z-index:2147483646;pointer-events:none';
                    el.innerHTML = html;
                    document.documentElement.append(el);
                    document.querySelector('.kh-cap').style.opacity = '0';
                }, { html: cardHtml(seg.lines, { url: true }) });
            } else {
                const fresh = !rec || rec.route !== seg.route;
                if (fresh) {
                    if (rec) await closeRecorder(rec, clips);
                    rec = await openRecorder(browser, storageState, rawDir);
                    rec.route = seg.route;
                    await rec.page.goto(`${BASE}${seg.route}${seg.id === 'problem' ? '#kh-cover' : ''}`, { waitUntil: 'domcontentloaded' });
                    if (seg.id === 'problem') rec.startWall = Date.now() - rec.tPage;
                    await waitReady(rec.page, seg.id === 'problem' ? SEGMENTS[1] : seg);
                    if (seg.id !== 'problem') {
                        rec.startWall = Date.now() - rec.tPage;
                        await sleep(600);
                    }
                    await rec.page.evaluate(() => history.replaceState({}, '', location.pathname));
                } else {
                    await rec.page.evaluate(() => { const c = document.querySelector('.kh-cap'); if (c) { c.style.transition = 'none'; c.style.opacity = '0'; } });
                }
                if (seg.id === 'problem') {
                    await sleep(Math.max(0, D - (Date.now() - start) - 500));
                    await rec.page.evaluate(() => {
                        const c = document.querySelector('[data-kh-cover]');
                        window.__khCoverDone = true;
                        if (c) { c.style.transition = 'opacity .45s'; c.style.opacity = '0'; setTimeout(() => c.remove(), 500); }
                    });
                    await sleep(500);
                    continue;
                }
                await rec.page.evaluate(() => { const c = document.querySelector('.kh-cap'); if (c) c.style.transition = ''; });
                // Thao tác đổi tab mở đầu đoạn làm trước khi hiện chữ, để chữ khớp màn hình đang hiện.
                const preStart = Date.now();
                while (seg.actions?.length && seg.actions[pre]?.click) {
                    await runAction(rec.page, seg.actions[pre], notes, seg.id);
                    pre += 1;
                    await rec.page.waitForLoadState('networkidle', { timeout: 800 }).catch(() => {});
                    await sleep(350);
                }
                await setCaption(rec.page, seg.lines);
                // Thời gian đổi tab tính vào thời lượng đoạn, nhưng chữ luôn hiện ≥ 70% thời lượng.
                start = Date.now() - Math.min(Date.now() - preStart, 0.3 * D);
            }
            const acts = (seg.actions ?? []).slice(pre);
            const remaining = Math.max(0, D - (Date.now() - start));
            const slot = acts.length ? remaining / (acts.length + 0.4) : remaining;
            for (const act of acts) {
                const at = Date.now();
                await runAction(rec.page, act, notes, seg.id);
                await sleep(Math.max(0, slot - (Date.now() - at)));
            }
            await sleep(Math.max(0, D - (Date.now() - start)));
            const over = Date.now() - start - D;
            if (over > 400) notes.push(`${seg.id}: vượt ${Math.round(over)}ms`);
        }
        if (rec) await closeRecorder(rec, clips);

        rec = await openRecorder(browser, storageState, rawDir);
        rec.brand = true;
        await playBrandCard(rec.page, outroHtml({ caption: 'ERP4U · Giới thiệu hệ thống' }), OUTRO_MS);
        await closeRecorder(rec, clips);
        writeFileSync(join(OUT_DIR, 'clips.json'), JSON.stringify({ clips }));
        return { clips, notes };
    } finally {
        await browser.close();
    }
}

/** Cắt đầu mỗi clip (đoạn tải trang) rồi nối lại. Video Playwright dài hơn giờ thực ~4–5%: quy mốc theo tỉ lệ. */
function buildTrimmed(ffmpeg, clips, outPath) {
    const parts = clips.map((c, i) => {
        const videoS = getVideoDurationSeconds(c.path, ffmpeg) ?? c.wallMs / 1000;
        const k = videoS / (c.wallMs / 1000);
        const ss = c.brand ? 0 : (c.startWall / 1000) * k + 0.35;
        const part = join(OUT_DIR, `clip${String(i).padStart(2, '0')}.mkv`);
        const res = spawnSync(ffmpeg, ['-y', '-loglevel', 'error', '-ss', ss.toFixed(2), '-i', c.path, '-vf', 'fps=25,scale=1440:900',
            '-an', '-c:v', 'libx264', '-crf', '14', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', part],
        { encoding: 'utf8', timeout: 600_000, maxBuffer: 64 << 20 });
        if (res.status !== 0) throw new Error('Cắt clip thất bại: ' + String(res.stderr).slice(-300));
        return part;
    });
    const list = join(OUT_DIR, 'clips.txt');
    writeFileSync(list, parts.map(f => `file '${f.replace(/\\/g, '/')}'`).join('\n'));
    const res = spawnSync(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', outPath],
        { encoding: 'utf8', timeout: 600_000, maxBuffer: 64 << 20 });
    if (res.status !== 0) throw new Error('Nối clip thất bại: ' + String(res.stderr).slice(-300));
}

function encodeMp4(ffmpeg, webm, mp4) {
    const res = spawnSync(ffmpeg, ['-y', '-i', webm, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-preset', 'medium',
        '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', mp4], { encoding: 'utf8', timeout: 600_000 });
    return res.status === 0 && existsSync(mp4);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    console.log(`Dự kiến: ${totalSeconds()}s`);
    // --resume: dùng lại các clip thô của lần quay trước (clips.json) để dựng lại hậu kỳ.
    const { clips, notes } = process.argv.includes('--resume')
        ? { ...JSON.parse(readFileSync(join(OUT_DIR, 'clips.json'), 'utf8')), notes: [] }
        : await main();
    const ffmpeg = findFullFfmpeg();
    if (!ffmpeg) throw new Error('Không tìm thấy ffmpeg đầy đủ');
    const trimmed = join(OUT_DIR, 'trimmed.mkv');
    buildTrimmed(ffmpeg, clips, trimmed);
    const musicPath = join(OUT_DIR, 'music.wav');
    await writeBackgroundMusic(musicPath, Math.ceil(totalSeconds()) + 15);
    const webm = join(OUT_DIR, 'erp4u-gioi-thieu.webm');
    const result = await finalizeBrandedVideo(trimmed, webm, { musicPath, ffmpegBin: ffmpeg });
    console.log('webm:', JSON.stringify(result));
    const mp4 = join(OUT_DIR, 'erp4u-gioi-thieu.mp4');
    console.log('mp4:', encodeMp4(ffmpeg, webm, mp4) ? 'ok' : 'lỗi');
    if (notes.length) console.log('Ghi chú:\n' + notes.join('\n'));
    writeFileSync(join(OUT_DIR, 'run-notes.txt'), notes.join('\n'));
}
