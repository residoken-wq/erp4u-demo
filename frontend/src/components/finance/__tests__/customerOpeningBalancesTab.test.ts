import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (rel: string) => readFile(new URL(rel, import.meta.url), 'utf8');

test('CustomerOpeningBalancesTab phân trang server, tìm kiếm trễ 300ms, lùi trang khi xoá và chống race', async () => {
  const src = await read('../CustomerOpeningBalancesTab.tsx');
  assert.match(src, /api\.get\('\/customer-debts\/opening-balances',\s*\{\s*params,\s*signal:\s*t\.signal\s*\}\)/);
  assert.match(src, /const params:\s*Record<string,\s*string \| number>\s*=\s*\{\s*page,\s*limit\s*\};/);
  assert.match(src, /if \(debouncedQ\) params\.q = debouncedQ;/);
  assert.match(src, /window\.setTimeout\(\(\) => \{\s*setPage\(1\);\s*setDebouncedQ\(nextQ\);\s*\}, 300\)/);
  assert.match(src, /createLatestGate\(\)/);
  assert.match(src, /if \(!t\.isCurrent\(\)\) return;/);
  assert.match(src, /pageToRetreatTo\(page,\s*nextTotal,\s*items\.length,\s*limit\)/);
  assert.match(src, /if \(rows\.length <= 1 && page > 1\) \{\s*setPage\(page - 1\);/);
  assert.match(src, /data\?\.totals\?\.amount/);
  assert.match(src, /data\?\.totals\?\.remaining/);
});

test('hai bảng công nợ đầu kỳ và sổ chi tiết có scroll ngang và cột Thao tác ghim phải ở màn rộng', async () => {
  const src = await read('../CustomerOpeningBalancesTab.tsx');
  assert.match(src, /useMobile\(\)/);
  assert.match(src, /fixed:\s*isMobile \? undefined : \('right' as const\)/);
  const scrolls = src.match(/scroll=\{\{\s*x:\s*\d+\s*\}\}/g) || [];
  assert.equal(scrolls.length, 2, 'cả bảng danh sách và bảng sổ chi tiết đều có scroll x');
});
