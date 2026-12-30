import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildZnsConfigPayload,
  getZnsSecretPlaceholder,
  getZnsWebhookUrl,
  ZNS_SAVED_SECRET_PLACEHOLDER,
} from '../znsConfig.ts';

const origin = 'https://tenant.example.com';
const enabled = { webhook_enabled: true };

test('webhook URL and OA key submission require an explicit true flag', () => {
  const value = randomBytes(16).toString('hex');
  const fields = { oa_secret_key: ` ${value} `, is_active: true };
  for (const config of [null, {}, { webhook_enabled: false }, JSON.parse('{"webhook_enabled":"true"}')]) {
    assert.equal(getZnsWebhookUrl(origin, config), null);
    assert.deepEqual(buildZnsConfigPayload(fields, config), { is_active: true });
  }
  assert.equal(getZnsWebhookUrl(origin, enabled), origin + '/api/zns/webhook');
  assert.deepEqual(buildZnsConfigPayload(fields, enabled), { oa_secret_key: value, is_active: true });
});

test('a saved OA key has its own placeholder and blank input preserves it', () => {
  const saved = { ...enabled, has_oa_secret_key: true };
  assert.equal(getZnsSecretPlaceholder('oa_secret_key', saved), ZNS_SAVED_SECRET_PLACEHOLDER);
  assert.notEqual(getZnsSecretPlaceholder('oa_secret_key', { has_secret_key: true }), ZNS_SAVED_SECRET_PLACEHOLDER);
  for (const oa_secret_key of ['', '   ', undefined]) {
    assert.deepEqual(buildZnsConfigPayload({ oa_secret_key }, saved), {});
  }
});
