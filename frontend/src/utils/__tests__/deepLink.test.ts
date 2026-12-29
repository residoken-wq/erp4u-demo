import test from 'node:test';
import assert from 'node:assert/strict';
import { safeInternalPath, apiOrigin, ordersLink, salesCustomerLink, portalLink } from '../deepLink.ts';

test('safeInternalPath', () => {
    assert.equal(safeInternalPath('/sales?x=1'), '/sales?x=1');
    assert.equal(safeInternalPath('//evil.com'), null);
    assert.equal(safeInternalPath('https://evil.com'), null);
    assert.equal(safeInternalPath('javascript:alert(1)'), null);
    assert.equal(safeInternalPath(undefined), null);
    assert.equal(safeInternalPath('/a\\b'), null);
});
test('apiOrigin', () => {
    assert.equal(apiOrigin('/api'), '');
    assert.equal(apiOrigin('https://h.example.com/api/'), 'https://h.example.com');
});
test('ordersLink', () => {
    assert.equal(ordersLink(5), '/orders?order=5');
    assert.equal(ordersLink(5, 'comments', '9'), '/orders?order=5&tab=comments&highlight=9');
    assert.equal(ordersLink(null), null);
});
test('salesCustomerLink', () => {
    assert.equal(salesCustomerLink(3), '/sales?customer=3');
    assert.equal(salesCustomerLink(undefined), null);
    assert.equal(salesCustomerLink(0), null);
});
test('portalLink', () => {
    assert.equal(portalLink('http://x', 'po', 'abc'), 'http://x/portal/po/abc');
    assert.equal(portalLink('http://x', 'po', undefined), null);
    assert.equal(portalLink('http://x', 'recruitment', ' '), null);
});
