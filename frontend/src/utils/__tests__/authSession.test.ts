import test from 'node:test';
import assert from 'node:assert/strict';
import { PUBLIC_AUTH_PATH_RE, isPublicAppRoute, readAppSession } from '../authSession.ts';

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

test('AppShell skips session refresh on the public portal with an expired stored token', async () => {
  const url = new URL('https://example.com/portal/quote/123#demo');
  const original = url.href;
  const storage = { getItem: (key: string) => key === 'token' ? 'expired-token' : '{"id":1}' };
  const refresh = async (pathname: string) => {
    if (readAppSession(pathname, storage)) url.pathname = '/login';
  };
  await refresh(url.pathname);
  assert.equal(url.href, original);
  assert.deepEqual(readAppSession('/sales', storage), { user: '{"id":1}' });
});
