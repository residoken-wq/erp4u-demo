import { positiveInt } from '../common/utils/positive-int';

export function buildRuntimeExtra(
  env: NodeJS.ProcessEnv,
  overrides: Record<string, unknown> = {},
) {
  // statement_timeout mặc định TẮT: migration chạy lúc khởi động (DB_AUTO_MIGRATE) có thể dài hơn 60 s.
  // Bật bằng DB_STATEMENT_TIMEOUT_MS khi đã kiểm các job/báo cáo dài.
  const statementTimeout = positiveInt(env.DB_STATEMENT_TIMEOUT_MS, 0);
  return {
    max: positiveInt(env.DB_POOL_MAX, 20),
    connectionTimeoutMillis: positiveInt(env.DB_POOL_ACQUIRE_TIMEOUT_MS, 10_000),
    idleTimeoutMillis: 30_000,
    ...(statementTimeout > 0 ? { statement_timeout: statementTimeout } : {}),
    idle_in_transaction_session_timeout: positiveInt(env.DB_IDLE_TX_TIMEOUT_MS, 60_000),
    ...overrides,
  };
}
