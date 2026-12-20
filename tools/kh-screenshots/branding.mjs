/**
 * Thương hiệu Conix cho video Knowledge Hub: intro, ending, watermark.
 * Màu theo Conix Brand Specification v3.0: Midnight Obsidian #0A0A0E, Electric Orange #FF5500,
 * Metallic Copper #C85A17, Titanium Sheen #D6C2B0, Electric Amber #FF9900.
 * Logo dựng bằng chữ (chưa có file logo vector); thay bằng ảnh khi có file chính thức.
 */

export const BRAND = {
    obsidian: '#0A0A0E',
    charcoal: '#16151A',
    orange: '#FF5500',
    copper: '#C85A17',
    titanium: '#D6C2B0',
    amber: '#FF9900',
    tagline: 'Connecting Ideas & Explorers',
};

// Quay dài hơn 1,25 lần vì video được tăng tốc 1,25 khi hậu kỳ → intro 3s, ending 3,5s.
export const INTRO_MS = 3750;
export const OUTRO_MS = 4375;
/** Thời lượng intro + ending cộng thêm vào giới hạn video nội dung. */
export const BRAND_SECONDS = Math.ceil((INTRO_MS + OUTRO_MS) / 1000) + 1;

const FONT = `'Segoe UI', 'Helvetica Neue', Arial, sans-serif`;
const METAL = `linear-gradient(180deg, #FFFFFF 0%, ${BRAND.titanium} 38%, #8E8379 52%, #E9DED3 70%, #B9AA9C 100%)`;

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

function wordmark(size) {
    // Chữ X có ánh cam như logo trong brand guideline.
    return `<div class="wm" style="font-size:${size}px">CONI<span class="x">X</span></div>`;
}

const baseCss = `
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:100%;height:100%;background:${BRAND.obsidian};overflow:hidden;font-family:${FONT}}
.stage{position:relative;width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center}
.glow{position:absolute;inset:0;background:radial-gradient(ellipse 55% 40% at 50% 52%, rgba(255,85,0,.16), rgba(200,90,23,.06) 45%, transparent 70%)}
.wm{position:relative;font-weight:700;letter-spacing:.08em;line-height:1;background:linear-gradient(105deg, transparent 42%, rgba(255,255,255,.95) 50%, transparent 58%) no-repeat -150% 0 / 60% 100%, ${METAL};-webkit-background-clip:text;background-clip:text;color:transparent}
.wm .x{background:linear-gradient(180deg, #FFE2CC 0%, ${BRAND.amber} 40%, ${BRAND.orange} 70%, ${BRAND.copper} 100%);-webkit-background-clip:text;background-clip:text;color:transparent}
@keyframes shine{to{background-position:250% 0, 0 0}}
.line{height:2px;width:0;margin-top:26px;background:linear-gradient(90deg, transparent, ${BRAND.copper}, ${BRAND.orange}, ${BRAND.amber}, transparent)}
.tag{margin-top:18px;color:${BRAND.titanium};font-size:22px;letter-spacing:.32em;text-transform:uppercase;opacity:0}
.sub{margin-top:30px;color:#9A928A;font-size:18px;letter-spacing:.12em;opacity:0}
.logo{position:relative;overflow:hidden;padding:6px 18px}
`;

/** Intro 3s: logo hiện dần từ mờ sang nét, vệt sáng kim loại lướt qua, gạch cam mở rộng, tagline hiện. */
export function introHtml({ title } = {}) {
    return `<!doctype html><html data-kh-brand><head><meta charset="utf-8"><style>${baseCss}
.logo{opacity:0;filter:blur(14px);transform:scale(.94);animation:in 1100ms cubic-bezier(.2,.7,.2,1) 150ms forwards}
.wm{animation:shine 1300ms ease-in-out 900ms forwards}
.line{animation:grow 900ms cubic-bezier(.2,.7,.2,1) 1200ms forwards}
.tag{animation:fade 700ms ease 1500ms forwards}
.sub{animation:fade 700ms ease 1900ms forwards}
.stage{animation:out 350ms ease ${INTRO_MS - 350}ms forwards}
@keyframes in{to{opacity:1;filter:blur(0);transform:scale(1)}}
@keyframes sweep{to{transform:translateX(120%)}}
@keyframes grow{to{width:420px}}
@keyframes fade{to{opacity:1}}
@keyframes out{to{opacity:0}}
</style></head><body><div class="stage">
<div class="logo">${wordmark(132)}</div>
<div class="line"></div><div class="tag">${escapeHtml(BRAND.tagline)}</div>
${title ? `<div class="sub">${escapeHtml(title)}</div>` : ''}
</div></body></html>`;
}

/** Ending: màn hình tối dần lên, logo trượt nhẹ lên, viền ánh đồng quét quanh, cuối cùng mờ về đen. */
export function outroHtml({ caption = 'ERP4U · Hướng dẫn sử dụng' } = {}) {
    return `<!doctype html><html data-kh-brand><head><meta charset="utf-8"><style>${baseCss}
.stage{opacity:0;animation:fade 500ms ease forwards, out 600ms ease ${OUTRO_MS - 600}ms forwards}
.logo{opacity:0;transform:translateY(18px);animation:rise 900ms cubic-bezier(.2,.7,.2,1) 250ms forwards}
.wm{animation:shine 1300ms ease-in-out 900ms forwards}
.line{animation:grow 800ms cubic-bezier(.2,.7,.2,1) 800ms forwards}
.tag{animation:fade 700ms ease 1100ms forwards}
.sub{animation:fade 700ms ease 1400ms forwards}
@keyframes rise{to{opacity:1;transform:none}}
@keyframes sweep{to{transform:translateX(120%)}}
@keyframes grow{to{width:360px}}
@keyframes fade{to{opacity:1}}
@keyframes out{from{opacity:1}to{opacity:0}}
</style></head><body><div class="stage">
<div class="logo">${wordmark(104)}</div>
<div class="line"></div><div class="tag">${escapeHtml(BRAND.tagline)}</div>
<div class="sub">${escapeHtml(caption)}</div>
</div></body></html>`;
}

function installWatermark(css) {
    if (window !== window.top) return;
    const add = () => {
        if (document.documentElement.hasAttribute('data-kh-brand') || document.querySelector('[data-kh-watermark]') || !document.body) return;
        const el = document.createElement('div');
        el.setAttribute('data-kh-watermark', '');
        el.setAttribute('aria-hidden', 'true');
        el.innerHTML = `<style>${css}</style><span class="kh-wm">CONI<b>X</b></span>`;
        document.documentElement.append(el);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', add);
    else add();
    new MutationObserver(add).observe(document, { childList: true, subtree: true });
}

const WATERMARK_CSS = `
[data-kh-watermark]{position:fixed;right:16px;top:3px;z-index:2147483646;pointer-events:none;opacity:.62}
html.kh-still [data-kh-watermark]{display:none!important}
.kh-wm{font:700 13px/1 ${FONT};letter-spacing:.1em;color:#6B6259;text-shadow:0 0 1px rgba(255,255,255,.8)}
.kh-wm b{font-weight:700;color:${BRAND.orange}}
`;

export const WATERMARK_SCRIPT = `(${installWatermark.toString()})(${JSON.stringify(WATERMARK_CSS)});`;

/** Phát intro/ending trên trang đang quay (không có request mạng, không dính watermark). */
export async function playBrandCard(page, html, ms) {
    await page.setContent(html, { waitUntil: 'load' });
    await page.waitForTimeout(ms);
}
