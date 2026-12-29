import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDesignPortalLink, designLinkWarning, DESIGN_LINK_NO_CUSTOMER_WARNING } from '../designPortal.ts';

test('buildDesignPortalLink dùng uuid của đơn thiết kế', () => {
    assert.equal(buildDesignPortalLink('https://x.example.com/', 'abc-123'), 'https://x.example.com/portal/quote/abc-123');
});

test('buildDesignPortalLink trả null khi thiếu uuid', () => {
    assert.equal(buildDesignPortalLink('https://x.example.com', undefined), null);
    assert.equal(buildDesignPortalLink('https://x.example.com', '  '), null);
});

test('designLinkWarning cảnh báo khi chưa gắn khách', () => {
    assert.equal(designLinkWarning({ uuid: 'u' }), DESIGN_LINK_NO_CUSTOMER_WARNING);
    assert.equal(designLinkWarning(null), DESIGN_LINK_NO_CUSTOMER_WARNING);
    assert.equal(designLinkWarning({ customer_id: 5 }), null);
    assert.equal(designLinkWarning({ customer: { id: 7 } }), null);
});
