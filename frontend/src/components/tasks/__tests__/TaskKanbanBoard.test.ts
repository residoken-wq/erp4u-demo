import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { JSDOM } from 'jsdom';
import dayjs from 'dayjs';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import * as labels from '../../../utils/projectLabels.ts';
import * as taskBoard from '../../../utils/taskBoard.ts';
import * as brand from '../../../theme/brand.ts';

const { createElement: h } = React;
const Box = ({ children }: React.PropsWithChildren) => h('div', null, children);

async function loadKanbanBoard() {
  const source = await readFile(new URL('../TaskKanbanBoard.tsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });

  const antd = {
    Avatar: ({ children, style }: any) => h('span', { 'data-avatar': 'true', style }, children),
    Button: ({ children, onClick }: any) => h('button', { type: 'button', onClick }, children),
    Badge: ({ count }: any) => h('span', { 'data-badge': String(count) }, String(count)),
    Checkbox: ({ checked, onChange, children }: any) =>
      h('label', null, h('input', { type: 'checkbox', checked: Boolean(checked), onChange: (e: any) => onChange?.({ target: { checked: e.currentTarget.checked } }) }), children),
    Empty: ({ description }: any) => h('div', { 'data-empty': 'true' }, description),
    Input: () => h('input'),
    Segmented: ({ value, options = [], onChange }: any) =>
      h('div', { 'data-segmented': 'true', 'data-value': value },
        options.map((opt: any) => h('button', { key: opt.value, type: 'button', 'data-scope': opt.value, onClick: () => onChange?.(opt.value) }, opt.label)),
      ),
    Select: ({ value, placeholder, options = [], onChange }: any) =>
      h('select', { 'aria-label': placeholder, value: value ?? '', onChange: (e: any) => onChange?.(e.currentTarget.value || undefined) },
        h('option', { value: '' }, '--'),
        options.map((opt: any) => h('option', { key: opt.value, value: opt.value }, opt.label)),
      ),
    Space: ({ children, style }: any) => h('div', { style }, children),
    Tag: ({ children, style }: any) => h('span', { style }, children),
    Tooltip: ({ children }: any) => h('span', null, children),
    Typography: { Text: ({ children }: any) => h('span', null, children) },
    message: { error() {}, warning() {}, success() {} },
  };

  const dndCore = {
    DndContext: ({ children }: any) => h('div', { 'data-dnd-context': 'true' }, children),
    PointerSensor: function PointerSensor() {},
    TouchSensor: function TouchSensor() {},
    useSensor: () => ({}),
    useSensors: () => [],
    useDraggable: () => ({ attributes: {}, listeners: {}, setNodeRef: () => {}, transform: null, isDragging: false }),
    useDroppable: () => ({ setNodeRef: () => {}, isOver: false }),
  };

  const icons = new Proxy({}, { get: () => () => null });
  const modules: Record<string, unknown> = {
    react: React,
    antd,
    '@ant-design/icons': icons,
    '@dnd-kit/core': dndCore,
    dayjs,
    '../../utils/api': { default: { put: async () => ({ data: {} }) }, __esModule: true },
    '../../utils/projectLabels': labels,
    '../../utils/taskBoard': taskBoard,
    '../../theme/brand': brand,
  };

  const compiled: any = { exports: {} };
  new Function('module', 'exports', 'require', code)(compiled, compiled.exports, (id: string) => {
    if (!(id in modules)) throw new Error(`Unexpected module import in test: ${id}`);
    return modules[id];
  });

  return compiled.exports.default as React.ComponentType<any>;
}

test('TaskKanbanBoard renders 4 flexible columns (>=220px) and wraps long card text', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const g = globalThis as any;
  const prev = { window: g.window, document: g.document, act: g.IS_REACT_ACT_ENVIRONMENT };
  g.window = dom.window;
  g.document = dom.window.document;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  try {
    const Board = await loadKanbanBoard();
    const root = createRoot(dom.window.document.getElementById('root')!);
    const tasks = [
      {
        id: 1,
        title: 'CongViecKhongCoKhoangTrangRatDaiDeKiemTraXuongDongTrongCotKanban',
        status: 'IN_PROGRESS',
        priority: 'HIGH',
        project: { id: 1, title: 'DuAnTenRatDaiKhongKhoangTrang' },
        milestone: { id: 2, title: 'MocTestRatDaiKhongKhoangTrang' },
        assignee: { id: 5, full_name: 'Nhân viên Demo 01' },
      },
    ];

    await act(async () => {
      root.render(h(Board, { tasks, currentUserId: 5, canUpdate: true, canViewAll: true, onOpenTask: () => {} }));
    });

    const boardRow = dom.window.document.querySelector('[data-dnd-context="true"] > div') as HTMLElement;
    assert.ok(boardRow);
    assert.equal(boardRow.style.overflowX, 'auto');
    assert.equal(boardRow.children.length, 4);

    for (const col of [...boardRow.children] as HTMLElement[]) {
      assert.ok(col.style.flex === '1 1 0px' || col.style.flex === '1 1 0', `unexpected flex: ${col.style.flex}`);
      assert.equal(col.style.minWidth, '220px');
      assert.equal(col.style.width, '');
    }

    const titleEl = [...dom.window.document.querySelectorAll('div')].find(
      (el) => el.childElementCount === 0 && (el.textContent || '') === 'CongViecKhongCoKhoangTrangRatDaiDeKiemTraXuongDongTrongCotKanban',
    ) as HTMLElement;
    assert.ok(titleEl);
    assert.equal(titleEl.style.wordBreak, 'break-word');
    const cardEl = titleEl.parentElement as HTMLElement;
    assert.equal(cardEl.style.overflow, 'hidden');

    await act(async () => { root.unmount(); });
  } finally {
    g.window = prev.window;
    g.document = prev.document;
    g.IS_REACT_ACT_ENVIRONMENT = prev.act;
    if (prev.window === undefined) delete g.window;
    if (prev.document === undefined) delete g.document;
    dom.window.close();
  }
});

test('TaskKanbanBoard shows small active filter hint in empty columns when Kanban filters are active', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const g = globalThis as any;
  const prev = { window: g.window, document: g.document, act: g.IS_REACT_ACT_ENVIRONMENT };
  g.window = dom.window;
  g.document = dom.window.document;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  try {
    const Board = await loadKanbanBoard();
    const root = createRoot(dom.window.document.getElementById('root')!);
    const tasks = [
      { id: 1, title: 'Việc Demo 1', status: 'TODO', priority: 'LOW', assignee_id: 99, due_date: dayjs().add(3, 'day').toISOString() },
    ];

    await act(async () => {
      root.render(h(Board, { tasks, currentUserId: 5, canUpdate: true, canViewAll: true, fixedProjectId: 1, onOpenTask: () => {} }));
    });

    const doc = dom.window.document;
    assert.doesNotMatch(doc.body.textContent || '', /Đang bật lọc Kanban/);

    // Bật "Việc của tôi"
    const mineBtn = doc.querySelector('button[data-scope="MINE"]') as HTMLButtonElement;
    await act(async () => { mineBtn.click(); });
    assert.match(doc.body.textContent || '', /Đang bật lọc Kanban: Việc của tôi/);

    // Chọn Mức độ = Cao + Chỉ quá hạn
    const prioritySelect = doc.querySelector('select[aria-label="Mức độ"]') as HTMLSelectElement;
    await act(async () => {
      prioritySelect.value = 'HIGH';
      prioritySelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    const overdueCheckbox = doc.querySelector('input[type="checkbox"]') as HTMLInputElement;
    await act(async () => { overdueCheckbox.click(); });

    assert.match(doc.body.textContent || '', /Đang bật lọc Kanban: Việc của tôi, Mức độ: Cao, Chỉ quá hạn/);

    // Tắt hết lọc -> dòng nhắc biến mất
    const allBtn = doc.querySelector('button[data-scope="ALL"]') as HTMLButtonElement;
    await act(async () => { allBtn.click(); });
    await act(async () => {
      prioritySelect.value = '';
      prioritySelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    await act(async () => { overdueCheckbox.click(); });
    assert.doesNotMatch(doc.body.textContent || '', /Đang bật lọc Kanban/);

    await act(async () => { root.unmount(); });
  } finally {
    g.window = prev.window;
    g.document = prev.document;
    g.IS_REACT_ACT_ENVIRONMENT = prev.act;
    if (prev.window === undefined) delete g.window;
    if (prev.document === undefined) delete g.document;
    dom.window.close();
  }
});
