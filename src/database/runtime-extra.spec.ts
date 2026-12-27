import { buildRuntimeExtra } from './runtime-extra';

describe('buildRuntimeExtra', () => {
  it('sets runtime pool and PostgreSQL timeouts (statement_timeout off by default)', () => {
    expect(buildRuntimeExtra({})).toEqual({
      max: 20, connectionTimeoutMillis: 10000, idleTimeoutMillis: 30000,
      idle_in_transaction_session_timeout: 60000,
    });
  });

  it('reads positive integers from the environment', () => {
    expect(buildRuntimeExtra({
      DB_POOL_MAX: '12', DB_POOL_ACQUIRE_TIMEOUT_MS: '4000',
      DB_STATEMENT_TIMEOUT_MS: '90000', DB_IDLE_TX_TIMEOUT_MS: '80000',
    })).toEqual({
      max: 12, connectionTimeoutMillis: 4000, idleTimeoutMillis: 30000,
      statement_timeout: 90000, idle_in_transaction_session_timeout: 80000,
    });
  });

  it('falls back on invalid values', () => {
    expect(buildRuntimeExtra({
      DB_POOL_MAX: '0', DB_POOL_ACQUIRE_TIMEOUT_MS: '2147483648',
      DB_STATEMENT_TIMEOUT_MS: '20s', DB_IDLE_TX_TIMEOUT_MS: '-1',
    })).toEqual(buildRuntimeExtra({}));
  });

  it('preserves caller options and gives them precedence', () => {
    const overrides = { options: '-c search_path=demo,public', max: 8 };
    expect(buildRuntimeExtra({ DB_POOL_MAX: '12' }, overrides))
      .toEqual({ ...buildRuntimeExtra({}), ...overrides });
  });
});
