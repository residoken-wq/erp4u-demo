import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildPendingReceiptLink,
  extractPeriodLockBlockError,
} from '../accountingPeriodLockError.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../');

test('extractPeriodLockBlockError chuẩn hóa lỗi 400 kèm tối đa 20 khoản chờ và tổng số', () => {
  assert.equal(extractPeriodLockBlockError({}), null);
  assert.equal(extractPeriodLockBlockError({ response: { data: { message: 'Lỗi khác' } } }), null);

  const parsed = extractPeriodLockBlockError({
    response: {
      data: {
        message: 'Không thể khóa kỳ 2026-11: còn 2 khoản thu đơn bán đang chờ xác nhận.',
        total: 2,
        items: [
          { id: 101, order_code: 'SO-101', date: '2026-10-15T00:00:00Z', amount: 250000 },
          { id: 102, order_code: 'SO-102', date: '2026-11-05', amount: 500000 },
        ],
      },
    },
  });

  assert.deepEqual(parsed, {
    message: 'Không thể khóa kỳ 2026-11: còn 2 khoản thu đơn bán đang chờ xác nhận.',
    total: 2,
    items: [
      { id: 101, order_code: 'SO-101', date: '2026-10-15', amount: 250000 },
      { id: 102, order_code: 'SO-102', date: '2026-11-05', amount: 500000 },
    ],
  });
});

test('buildPendingReceiptLink tạo đường dẫn mở khoản thu theo mẫu ?transaction= và tháng của khoản thu', () => {
  assert.equal(
    buildPendingReceiptLink({ id: 101, date: '2026-10-15' }),
    '/finance?tab=INCOME&month=2026-10&transaction=101',
  );
  assert.equal(
    buildPendingReceiptLink({ id: 102, date: '' }),
    '/finance?tab=INCOME&transaction=102',
  );
});

test('AccountingPeriodsTab và FinancePage nối danh sách chặn khóa kỳ với mở khoản thu', () => {
  const tabSrc = readFileSync(resolve(root, 'src/components/finance/AccountingPeriodsTab.tsx'), 'utf8');
  assert.ok(tabSrc.includes('extractPeriodLockBlockError'));
  assert.ok(tabSrc.includes('buildPendingReceiptLink'));
  assert.ok(tabSrc.includes('Mở khoản thu'));
  assert.equal(/[\u{1F300}-\u{1FAFF}]/u.test(tabSrc), false);

  const financeSrc = readFileSync(resolve(root, 'src/pages/FinancePage.tsx'), 'utf8');
  assert.ok(financeSrc.includes("params.get('transaction')"));
  assert.ok(financeSrc.includes("params.get('month')"));
});
