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

const { createElement: h } = React;
const Box = ({ children }: React.PropsWithChildren) => h('div', null, children);

async function loadKanbanBoard() {
  const source = await readFile(new URL('../TaskKanbanBoard.tsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });

  const antd = {
    Avatar: ({ children, style }: any) => h('span', { 'data-avatar': 'true', style }, children),
    Button: ({ children, onClick }: any) => h('button', { type: 'button', onClick }, children),
    Badge: ({ count }: any) => h('span', { 'data-badge': String(count) }, String(count)),
    Checkbox: ({ children }: any) => h('label', null, children),
    Empty: () => h('div', { 'data-empty': 'true' }),
    Input: () => h('input'),
    Segmented: () => h('div'),
    Select: () => h('div'),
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
