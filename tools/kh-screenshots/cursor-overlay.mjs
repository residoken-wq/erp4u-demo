export function boxCenter({ x, y, width, height }) {
    return { x: x + width / 2, y: y + height / 2 };
}

function installCursor() {
    if (window !== window.top) return;
    const layer = document.createElement('div');
    layer.setAttribute('aria-hidden', 'true');
    layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647';
    layer.innerHTML = `
        <style>html.kh-still [data-kh-cursor] { visibility:hidden !important; }</style>
        <svg width="24" height="24" viewBox="0 0 24 24" style="position:absolute;display:none;pointer-events:none">
            <path d="M2 2 L20 14 L12 15 L16 22 L12 24 L8 16 L2 21 Z"
                  fill="#111827" stroke="white" stroke-width="1.6" stroke-linejoin="round"/>
        </svg>`;
    layer.dataset.khCursor = '';
    const arrow = layer.querySelector('svg');
    function move({ clientX, clientY }) {
        if (!layer.isConnected) document.documentElement.append(layer);
        arrow.style.display = 'block';
        arrow.style.transform = `translate(${clientX - 2}px,${clientY - 2}px)`;
    }
    window.addEventListener('mousemove', move, true);
    window.addEventListener('mousedown', event => {
        move(event);
        const ring = document.createElement('div');
        ring.style.cssText = 'position:absolute;width:40px;height:40px;box-sizing:border-box;border:4px solid #ff4560;border-radius:50%;pointer-events:none';
        ring.style.left = `${event.clientX - 20}px`;
        ring.style.top = `${event.clientY - 20}px`;
        layer.insertBefore(ring, arrow);
        const ripple = ring.animate([
            { transform: 'scale(.2)', opacity: 1 },
            { transform: 'scale(1.3)', opacity: 0 },
        ], 400);
        ripple.onfinish = ripple.oncancel = () => ring.remove();
    }, true);
}

export const CURSOR_SCRIPT = `(${installCursor.toString()})();`;

export async function takeStill(page, options) {
    if (!page.video()) return page.screenshot(options);
    await page.evaluate(() => document.documentElement.classList.add('kh-still'));
    try {
        return await page.screenshot(options);
    } finally {
        await page.evaluate(() => document.documentElement.classList.remove('kh-still'));
    }
}
