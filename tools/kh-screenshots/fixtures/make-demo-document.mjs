// Sinh ảnh chứng từ GIẢ cho video AI-012 (báo giá nhà cung cấp). Chạy: node fixtures/make-demo-document.mjs
// Không logo/thương hiệu thật; mọi tên, số liệu đều là dữ liệu mẫu.
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

export const OUTPUT = fileURLToPath(new URL('./demo-supplier-quote.png', import.meta.url));

const rows = [
    ['1', 'Nguyên phụ liệu Test 01', 'cái', '10', '20.000', '200.000'],
    ['2', 'Nguyên phụ liệu Test 02', 'cái', '5', '25.000', '125.000'],
];
const html = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#fff;font-family:Arial,sans-serif;color:#111">
<div style="position:relative;width:900px;height:620px;padding:40px;box-sizing:border-box;border:2px solid #999">
<div style="position:absolute;top:150px;left:120px;font-size:96px;font-weight:700;color:rgba(200,0,0,.12);transform:rotate(-18deg)">MẪU DEMO</div>
<h2 style="margin:0">BÁO GIÁ — MẪU DEMO</h2>
<p style="margin:6px 0">Nhà cung cấp: <b>Công ty Test 01</b><br>Địa chỉ: 1 Đường Mẫu, Quận Test<br>Điện thoại: 0900000001 · Email: ncc@example.com</p>
<p style="margin:6px 0">Số báo giá: DEMO-BG-0001 · Ngày: 24/12/2026<br>Kính gửi: Công ty Demo (dữ liệu giả, không có giá trị)</p>
<table style="width:100%;border-collapse:collapse;margin-top:16px;font-size:16px">
<tr style="background:#eee">${['STT', 'Tên hàng', 'ĐVT', 'SL', 'Đơn giá', 'Thành tiền'].map(h => `<th style="border:1px solid #777;padding:8px">${h}</th>`).join('')}</tr>
${rows.map(r => `<tr>${r.map((c, i) => `<td style="border:1px solid #777;padding:8px;text-align:${i > 2 ? 'right' : 'left'}">${c}</td>`).join('')}</tr>`).join('')}
<tr><td colspan="5" style="border:1px solid #777;padding:8px;text-align:right"><b>Tổng cộng</b></td><td style="border:1px solid #777;padding:8px;text-align:right"><b>325.000</b></td></tr>
</table>
<p style="margin-top:24px;font-size:14px">Tài liệu giả tự sinh để minh hoạ hướng dẫn sử dụng. Không phải chứng từ thật.</p>
</div></body>`;

const browser = await chromium.launch(process.env.DEMO_DOC_CHANNEL ? { channel: process.env.DEMO_DOC_CHANNEL } : {});
try {
    const page = await browser.newPage({ viewport: { width: 900, height: 620 } });
    await page.setContent(html);
    await writeFile(OUTPUT, await page.screenshot({ type: 'png' }));
} finally {
    await browser.close();
}
console.log(`Đã ghi ${OUTPUT}`);
