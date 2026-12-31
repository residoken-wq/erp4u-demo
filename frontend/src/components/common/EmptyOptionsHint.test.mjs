import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

const source = readFileSync(new URL('./EmptyOptionsHint.tsx', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  fileName: 'EmptyOptionsHint.tsx',
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020 },
});
const component = {};
new Function('exports', 'require', outputText)(component, createRequire(import.meta.url));
const hint = props => component.default({ label: 'khách hàng', to: '/customers', hasOptions: false, ...props });

test('Danh sách trống mở trang tạo trong tab mới và giữ focus của Select', () => {
  const element = hint();
  const html = renderToStaticMarkup(element);
  assert.match(html, /Chưa có khách hàng\./);
  assert.ok(html.includes('href="/customers" target="_blank" rel="noopener">Thêm khách hàng</a>'));
  let prevented = false;
  element.props.children[1].props.onMouseDown({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
});

test('Không có quyền tạo vẫn tải lại được mà không cần tải lại trang', () => {
  let calls = 0;
  const props = { to: undefined, onReload: () => { calls++; } };
  const element = hint(props);
  const html = renderToStaticMarkup(element);
  assert.doesNotMatch(html, /href=|tải lại trang/);
  assert.match(html, /Tải lại/);
  element.props.children.at(-1).props.onClick();
  assert.equal(calls, 1);
  const error = renderToStaticMarkup(hint({ ...props, error: true }));
  assert.match(error, /Thử lại/);
  assert.doesNotMatch(error, /Chưa có/);
});

test('Đang tải', () => {
  assert.equal(renderToStaticMarkup(hint({ loading: true })), 'Đang tải...');
});

test('Có dữ liệu nhưng tìm không ra', () => {
  assert.equal(renderToStaticMarkup(hint({ hasOptions: true })), 'Không tìm thấy kết quả phù hợp');
});

test('Lỗi tải không hiển thị lời mời tạo dữ liệu', () => {
  assert.equal(renderToStaticMarkup(hint({ error: true })), 'Không tải được danh sách khách hàng.');
});
