import assert from 'node:assert/strict';
import test from 'node:test';
import { buildWebsiteLink, normalizeWebsiteUrl } from '../companyWebsite.ts';

test('normalizes company domains and preserves explicit HTTP', () => {
    assert.equal(normalizeWebsiteUrl('  example.com/shop  '), 'https://example.com/shop');
    assert.equal(normalizeWebsiteUrl('example.com:8443/shop'), 'https://example.com:8443/shop');
    assert.equal(normalizeWebsiteUrl('HTTP://example.com/shop'), 'http://example.com/shop');
});

test('rejects missing, invalid and non-web addresses', () => {
    for (const raw of [null, undefined, 42, ' ', 'bad url', 'https://', 'javascript:alert(1)',
        'data:text/html,test', 'ftp://example.com', 'mailto:user@example.com', 'file:///tmp']) {
        assert.equal(normalizeWebsiteUrl(raw), null);
        assert.equal(buildWebsiteLink(raw, '/san-pham'), null);
    }
});

test('appends paths under the configured website and keeps its origin', () => {
    assert.equal(buildWebsiteLink('example.com/shop/?q=1#top', '/san-pham'), 'https://example.com/shop/san-pham');
    assert.equal(buildWebsiteLink('http://example.com', 'san-pham'), 'http://example.com/san-pham');
    assert.equal(buildWebsiteLink('example.com/', '//other.example.com'), 'https://example.com/other.example.com');
});
