import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (rel: string) => readFile(new URL(rel, import.meta.url), 'utf8');

test('tab công nợ đầu kỳ chặn nhập khi chưa có ngày chuyển đổi và cho cài ngay tại chỗ', async () => {
  const src = await read('../CustomerOpeningBalancesTab.tsx');
  assert.match(src, /<OpeningConversionDateCard onChanged=\{\(\) => load\(\)\} \/>/);
  assert.match(src, /!conversionDate && !loading && canSetConversionDate/);
  assert.match(src, /usePermission\('SYSTEM'\)/);
  assert.equal((src.match(/disabled=\{!conversionDate\}/g) || []).length, 2, 'cả nút nhập tay và nút Excel đều bị khoá');
});

test('thẻ ngày chuyển đổi báo lại cho nơi nhúng sau khi lưu/khoá', async () => {
  const src = await read('../../settings/OpeningConversionDateCard.tsx');
  assert.equal((src.match(/if \(data\) onChanged\?\.\(data\);/g) || []).length, 2);
});

test('hộp nhập Excel hiện thông điệp lỗi của máy chủ thay vì "Lỗi server / Mạng"', async () => {
  const src = await read('../../ExcelUploadModal.tsx');
  assert.match(src, /errors: \[\{ error: detail \|\| 'Lỗi server \/ Mạng' \}\]/);
});
