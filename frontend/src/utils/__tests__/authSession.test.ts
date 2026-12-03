import test from 'node:test';
import assert from 'node:assert/strict';
import { PUBLIC_AUTH_PATH_RE, isPublicAppRoute } from '../authSession.ts';

test('authSession public route checks exclude auth/activation/portal routes from authenticated providers (F-03)', () => {
  const publicAuthPaths = [
    '/forgot-password',
    '/forgot-password/',
    '/reset-password',
    '/reset-password/',
    '/activate',
    '/activate/',
  ];

  for (const path of publicAuthPaths) {
    assert.equal(PUBLIC_AUTH_PATH_RE.test(path), true, `Expected PUBLIC_AUTH_PATH_RE to match ${path}`);
    assert.equal(isPublicAppRoute(path), true, `Expected isPublicAppRoute to be true for ${path}`);
  }

  assert.equal(isPublicAppRoute('/portal/quote/123'), true);
  assert.equal(isPublicAppRoute('/portal/login'), true);

  for (const appPath of ['/', '/login', '/sales', '/users', '/reset-password/extra']) {
    assert.equal(isPublicAppRoute(appPath), false, `Expected isPublicAppRoute to be false for ${appPath}`);
  }
});
