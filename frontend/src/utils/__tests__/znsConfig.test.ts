import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ZNS_DEFAULT_PLACEHOLDERS,
  ZNS_SAVED_SECRET_PLACEHOLDER,
  buildZnsConfigPayload,
  getZnsSecretPlaceholder,
  isZnsSecretKeyRequired,
  resolveZnsSecretState,
} from '../znsConfig.ts';

test('resolveZnsSecretState reads has_* flags and supports legacy string fields', () => {
  assert.deepEqual(resolveZnsSecretState(null), {
    hasSecretKey: false,
    hasAccessToken: false,
    hasRefreshToken: false,
  });

  assert.deepEqual(
    resolveZnsSecretState({
      has_secret_key: true,
      has_access_token: false,
      has_refresh_token: true,
    }),
    {
      hasSecretKey: true,
      hasAccessToken: false,
      hasRefreshToken: true,
    },
  );

  // Legacy API returns plain strings without has_* booleans
  assert.deepEqual(
    resolveZnsSecretState({
      secret_key: 'sec-1',
      access_token: 'tok-1',
      refresh_token: '   ',
    }),
    {
      hasSecretKey: true,
      hasAccessToken: true,
      hasRefreshToken: false,
    },
  );
});

test('isZnsSecretKeyRequired is true only when neither has_secret_key nor legacy secret_key is present', () => {
  assert.equal(isZnsSecretKeyRequired(undefined), true);
  assert.equal(isZnsSecretKeyRequired({ has_secret_key: false }), true);
  assert.equal(isZnsSecretKeyRequired({ has_secret_key: false, secret_key: '' }), true);
  assert.equal(isZnsSecretKeyRequired({ has_secret_key: true }), false);
  assert.equal(isZnsSecretKeyRequired({ secret_key: 'sec-1' }), false);
});

test('getZnsSecretPlaceholder switches between saved and default placeholders per field', () => {
  assert.equal(
    getZnsSecretPlaceholder('secret_key', { has_secret_key: false }),
    ZNS_DEFAULT_PLACEHOLDERS.secret_key,
  );
  assert.equal(
    getZnsSecretPlaceholder('access_token', { has_access_token: false }),
    ZNS_DEFAULT_PLACEHOLDERS.access_token,
  );
  assert.equal(
    getZnsSecretPlaceholder('refresh_token', { has_refresh_token: false }),
    ZNS_DEFAULT_PLACEHOLDERS.refresh_token,
  );

  assert.equal(
    getZnsSecretPlaceholder('secret_key', { has_secret_key: true }),
    ZNS_SAVED_SECRET_PLACEHOLDER,
  );
  assert.equal(
    getZnsSecretPlaceholder('access_token', { access_token: 'tok-1' }),
    ZNS_SAVED_SECRET_PLACEHOLDER,
  );
  assert.equal(
    getZnsSecretPlaceholder('refresh_token', { has_refresh_token: true }),
    ZNS_SAVED_SECRET_PLACEHOLDER,
  );
});

test('buildZnsConfigPayload omits empty secret fields and preserves non-empty values', () => {
  const input = {
    app_id: '123456',
    oa_id: '789012',
    secret_key: '',
    access_token: '   ',
    refresh_token: undefined,
    order_confirm_template_id: '632184',
    is_active: true,
  };
  const payload = buildZnsConfigPayload(input);
  assert.deepEqual(payload, {
    app_id: '123456',
    oa_id: '789012',
    order_confirm_template_id: '632184',
    is_active: true,
  });
  assert.equal('secret_key' in payload, false);
  assert.equal('access_token' in payload, false);
  assert.equal('refresh_token' in payload, false);

  const updated = buildZnsConfigPayload({
    app_id: '123456',
    secret_key: ' sec-2 ',
    access_token: 'tok-2',
    refresh_token: '',
  });
  assert.deepEqual(updated, {
    app_id: '123456',
    secret_key: 'sec-2',
    access_token: 'tok-2',
  });
  assert.equal('refresh_token' in updated, false);
});
