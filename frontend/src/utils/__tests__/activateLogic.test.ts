import test from 'node:test';
import assert from 'node:assert';
import {
  validatePassword,
  validatePasswordMatch,
  extractTokenFromQuery,
  clearTokenFromUrl,
  mapActivationApiError,
} from '../activateLogic.ts';

test('activateLogic - password validation', async (t) => {
  await t.test('rejects empty, null, or undefined password', () => {
    assert.strictEqual(validatePassword('').valid, false);
    assert.strictEqual(validatePassword(null).valid, false);
    assert.strictEqual(validatePassword(undefined).valid, false);
    assert.strictEqual(
      validatePassword('').message,
      'Vui lòng nhập mật khẩu mới.',
    );
  });

  await t.test('rejects password shorter than 10 characters', () => {
    const res = validatePassword('Pass12345'); // 9 chars
    assert.strictEqual(res.valid, false);
    assert.strictEqual(res.message, 'Mật khẩu phải có ít nhất 10 ký tự.');
  });

  await t.test('accepts password with 10 or more characters', () => {
    assert.strictEqual(validatePassword('1234567890').valid, true);
    assert.strictEqual(validatePassword('SafePassword2026!').valid, true);
    assert.strictEqual(validatePassword('SafePassword2026!').message, undefined);
  });
});

test('activateLogic - password confirmation match', async (t) => {
  await t.test('rejects missing or empty confirmation', () => {
    const res = validatePasswordMatch('Secret12345', '');
    assert.strictEqual(res.valid, false);
    assert.strictEqual(res.message, 'Vui lòng xác nhận mật khẩu mới.');
  });

  await t.test('rejects mismatching passwords', () => {
    const res = validatePasswordMatch('Secret12345', 'Secret54321');
    assert.strictEqual(res.valid, false);
    assert.strictEqual(res.message, 'Mật khẩu xác nhận không khớp.');
  });

  await t.test('accepts matching passwords', () => {
    const res = validatePasswordMatch('Secret12345!', 'Secret12345!');
    assert.strictEqual(res.valid, true);
    assert.strictEqual(res.message, undefined);
  });
});

test('activateLogic - token extraction from query', async (t) => {
  await t.test('extracts token from standard ?token= query string', () => {
    const token = extractTokenFromQuery('?token=test-token-uuid-12345');
    assert.strictEqual(token, 'test-token-uuid-12345');
  });

  await t.test('extracts token among multiple parameters and trims whitespace', () => {
    const token = extractTokenFromQuery('?email=admin@example.com&token=  my-token-abc  &source=email');
    assert.strictEqual(token, 'my-token-abc');
  });

  await t.test('returns null when token is missing or empty', () => {
    assert.strictEqual(extractTokenFromQuery(''), null);
    assert.strictEqual(extractTokenFromQuery('?email=test@example.com'), null);
    assert.strictEqual(extractTokenFromQuery('?token='), null);
    assert.strictEqual(extractTokenFromQuery('?token=   '), null);
  });
});

test('activateLogic - clearTokenFromUrl', async (t) => {
  await t.test('removes token from url via replaceState preserving other params', () => {
    let replacedUrl: string | null = null;
    let replaceCallCount = 0;

    const mockWin = {
      location: {
        pathname: '/activate',
        search: '?token=sensitive-secret-token-123&email=admin@example.com',
      },
      document: { title: 'Kích hoạt' },
      history: {
        replaceState: (_state: any, _title: string, url?: string | URL | null) => {
          replaceCallCount++;
          replacedUrl = String(url);
        },
      },
    };

    clearTokenFromUrl(mockWin);
    assert.strictEqual(replaceCallCount, 1);
    assert.strictEqual(replacedUrl, '/activate?email=admin%40example.com');
  });

  await t.test('clears entire search when token is the only param', () => {
    let replacedUrl: string | null = null;

    const mockWin = {
      location: {
        pathname: '/activate',
        search: '?token=secret123',
      },
      document: { title: 'Kích hoạt' },
      history: {
        replaceState: (_state: any, _title: string, url?: string | URL | null) => {
          replacedUrl = String(url);
        },
      },
    };

    clearTokenFromUrl(mockWin);
    assert.strictEqual(replacedUrl, '/activate');
  });

  await t.test('does nothing when no token in search', () => {
    let replaceCallCount = 0;
    const mockWin = {
      location: { pathname: '/activate', search: '?email=admin@example.com' },
      document: { title: 'Kích hoạt' },
      history: {
        replaceState: () => {
          replaceCallCount++;
        },
      },
    };

    clearTokenFromUrl(mockWin);
    assert.strictEqual(replaceCallCount, 0);
  });
});

test('activateLogic - mapActivationApiError', async (t) => {
  await t.test('maps 404 (standalone core without cloud API) to friendly error', () => {
    const msg = mapActivationApiError(404);
    assert.match(msg, /core độc lập/i);
    assert.match(msg, /quản trị viên/i);
  });

  await t.test('maps 429 rate limit errors with and without retryAfter', () => {
    const msg1 = mapActivationApiError(429, { retryAfter: 60 });
    assert.match(msg1, /60 giây/);

    const msg2 = mapActivationApiError(429, {});
    assert.match(msg2, /quá nhiều lần/);
  });

  await t.test('maps 400 invalid or expired token error', () => {
    const msg = mapActivationApiError(400, {
      message: 'Invalid or expired activation token',
    });
    assert.match(msg, /không hợp lệ, đã hết hạn hoặc đã được sử dụng/i);
  });

  await t.test('maps 400 password length error', () => {
    const msg = mapActivationApiError(400, {
      message: 'Password must be at least 10 characters long',
    });
    assert.strictEqual(msg, 'Mật khẩu phải có ít nhất 10 ký tự.');
  });

  await t.test('maps 400 subdomain requirement error', () => {
    const msg = mapActivationApiError(400, {
      message: 'Activation must be executed from a valid tenant subdomain context',
    });
    assert.match(msg, /tên miền của tổ chức/i);
  });

  await t.test('falls back to general error message when status is unknown or 500', () => {
    const msg = mapActivationApiError(500, { message: 'Internal server error' });
    assert.strictEqual(msg, 'Internal server error');

    const defaultMsg = mapActivationApiError();
    assert.match(defaultMsg, /Kích hoạt tài khoản thất bại/);
  });
});
