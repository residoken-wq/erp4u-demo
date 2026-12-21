import assert from 'node:assert/strict';
import test from 'node:test';
import { PROMO_FOOTER, PROMO_MAX_SECONDS, SEGMENTS, totalSeconds } from '../promo-plan.mjs';

test('kịch bản promo có tổng thời lượng (cả intro/outro) ≤ 120 giây', () => {
    assert.ok(totalSeconds() <= PROMO_MAX_SECONDS, `tổng ${totalSeconds()}s`);
});

test('mỗi đoạn promo có chữ không rỗng, ≤ 2 dòng, ≤ 12 từ/dòng', () => {
    for (const seg of SEGMENTS) {
        assert.ok(seg.secs > 0, seg.id);
        assert.ok(seg.lines.length >= 1 && seg.lines.length <= 2, seg.id);
        for (const line of seg.lines) {
            assert.ok(line.trim().length > 0, seg.id);
            assert.ok(line.trim().split(/\s+/).length <= 12, `${seg.id}: ${line}`);
        }
    }
});

test('promo không chứa trợ lý AI, số liệu hiệu quả hay lời chứng thực', () => {
    const text = SEGMENTS.flatMap(s => s.lines).join(' ').toLowerCase();
    assert.ok(!/\bai\b|copilot|chatbot/.test(text));
    assert.ok(!/\d+\s*%|tiết kiệm|tăng\s+\d|khách hàng nói|phản hồi/.test(text));
    assert.ok(PROMO_FOOTER.includes('Dữ liệu minh hoạ'));
});
