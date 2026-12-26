import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

// Node không chạy trực tiếp TSX. Chỉ nạp hàm thuần, bỏ qua các phụ thuộc giao diện.
const source = readFileSync(new URL('./QuoteComposerPage.tsx', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
    fileName: 'QuoteComposerPage.tsx',
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020 },
});
const page = {};
new Function('exports', 'require', outputText)(page, () => ({}));

test('Chỉ nhận lượt tải mới nhất khi lưu và tải lại cùng báo giá', () => {
    const current = { id: '12', turn: 3 };
    assert.equal(page.isCurrentLoad('12', 2, current), false);
    assert.equal(page.isCurrentLoad('12', 3, current), true);
});

test('Bỏ phản hồi khi đổi báo giá hoặc đóng trang', () => {
    assert.equal(page.isCurrentLoad('12', 1, { id: '13', turn: 1 }), false);
    assert.equal(page.isCurrentLoad('12', 1, null), false);
});

test('Trang tạo mới chỉ nhận lượt tải không có ID', () => {
    const current = { turn: 1 };
    assert.equal(page.isCurrentLoad(undefined, 1, current), true);
    assert.equal(page.isCurrentLoad('12', 1, current), false);
});
