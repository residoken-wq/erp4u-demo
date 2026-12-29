import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { JSDOM } from 'jsdom';
import dayjs from 'dayjs';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import * as labels from '../../utils/projectLabels.ts';
import { brandColors } from '../../theme/brand.ts';

const { createElement: h } = React;
const Box = ({ children }: React.PropsWithChildren) => h('div', null, children);

type LoadOpts = {
  tasks?: any[];
  getTasksImpl?: () => any[] | Promise<any[]>;
  putImpl?: (url: string, body: any) => Promise<any>;
  canUpdate?: boolean;
};

async function loadTasksPage(tasksDataOrOpts: any[] | LoadOpts) {
  const opts: LoadOpts = Array.isArray(tasksDataOrOpts) ? { tasks: tasksDataOrOpts } : tasksDataOrOpts;
  const source = await readFile(new URL('../TasksPage.tsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });

  let lastTableProps: any = null;
  const calls = {
    getTasks: 0,
    put: [] as Array<{ url: string; body: any }>,
    warning: [] as string[],
    error: [] as string[],
    success: [] as string[],
    formValues: {} as Record<string, any>,
  };

  const formFinishRef = { current: null as null | ((vals: any) => any) };
  const formInstance = {
    getFieldsValue: () => ({ ...calls.formValues }),
    setFieldsValue(vals: any) {
      calls.formValues = { ...calls.formValues, ...vals };
    },
    resetFields() {
      calls.formValues = {};
    },
    submit() {
      return formFinishRef.current?.({ ...calls.formValues });
    },
  };

  const Form: any = ({ children, onFinish }: any) => {
    formFinishRef.current = onFinish || null;
    return h('form', null, children);
  };
  Form.Item = Box;
  Form.useForm = () => [formInstance];

  const Input: any = ({ value, onChange, placeholder, 'aria-label': ariaLabel }: any) =>
    h('input', {
      value: value ?? '',
      placeholder,
      'aria-label': ariaLabel,
      onChange: () => {},
      onInput: (e: any) => onChange?.({ target: { value: e.currentTarget.value } }),
    });
  Input.TextArea = () => null;

  const Select: any = ({ value, onChange, disabled, 'aria-label': ariaLabel, children }: any) =>
    ariaLabel === 'Đổi trạng thái công việc'
      ? h(
          'select',
          {
            disabled, value: value ?? '',
            'aria-label': ariaLabel,
            onChange: (e: any) => onChange?.(e.currentTarget.value),
          },
          React.Children.map(children, (child: any) =>
            child ? h('option', { value: child.props?.value }, child.props?.value) : null,
          ),
        )
      : h('div', null, children);
  Select.Option = Box;

  const Radio: any = () => null;
  Radio.Group = ({ children, onChange }: any) =>
    h(
      'div',
      { 'data-radio-group': 'true' },
      React.Children.map(children, (child: any) =>
        React.cloneElement(child, { onSelectValue: (v: string) => onChange?.({ target: { value: v } }) }),
      ),
    );
  Radio.Button = ({ value, children, onSelectValue }: any) =>
    h('button', { type: 'button', 'data-filter-value': value, onClick: () => onSelectValue?.(value) }, children);

  const Segmented = ({ options, onChange }: any) =>
    h(
      'div',
      { 'data-segmented': 'true' },
      options.map((opt: any) =>
        h('button', { key: opt.value, type: 'button', 'data-mode': opt.value, onClick: () => onChange?.(opt.value) }, opt.label),
      ),
    );

  const Table = ({ dataSource = [], columns = [], scroll, locale }: any) => {
    lastTableProps = { dataSource, columns, scroll, locale };
    if (!dataSource.length) {
      return h('div', { 'data-empty': 'true' }, locale?.emptyText ?? 'DEFAULT_EMPTY');
    }
    return h(
      'table',
      { 'data-scroll-x': String(scroll?.x ?? '') },
      h(
        'thead',
        null,
        h('tr', null, columns.map((c: any, idx: number) => h('th', { key: c.key || c.dataIndex || idx }, c.title))),
      ),
      h(
        'tbody',
        null,
        dataSource.map((row: any) =>
          h(
            'tr',
            { key: row.id },
            columns.map((c: any, idx: number) => {
              const val = c.dataIndex ? row[c.dataIndex] : row;
              const content = c.render ? (c.dataIndex ? c.render(val, row) : c.render(row)) : val;
              return h('td', { key: c.key || c.dataIndex || idx }, content);
            }),
          ),
        ),
      ),
    );
  };

  const Text = ({ children, type, strong, style }: any) =>
    h('span', { 'data-type': type, 'data-strong': strong ? 'true' : undefined, style }, children);

  const antd = {
    Alert: ({ description }: any) => h('div', { role: 'alert' }, description),
    Card: ({ title, children }: any) => h('div', null, title, children),
    Table,
    Button: ({ children, onClick, 'aria-label': ariaLabel }: any) => h('button', { type: 'button', 'aria-label': ariaLabel, onClick }, children),
    Tag: ({ children }: any) => h('span', null, children),
    Modal: ({ open, onOk, onCancel, okText, cancelText, children }: any) =>
      open
        ? h(
            'div',
            { 'data-modal': 'task' },
            children,
            h('button', { type: 'button', 'data-modal-ok': 'true', onClick: onOk }, okText || 'OK'),
            h('button', { type: 'button', 'data-modal-cancel': 'true', onClick: onCancel }, cancelText || 'Cancel'),
          )
        : null,
    Form,
    Input,
    Select,
    DatePicker: () => null,
    Row: Box,
    Col: Box,
    message: {
      success: (m: string) => calls.success.push(m),
      error: (m: string) => calls.error.push(m),
      warning: (m: string) => calls.warning.push(m),
    },
    Radio,
    Popconfirm: Box,
    Segmented,
    Tooltip: ({ children }: any) => h('span', null, children),
    Typography: { Text },
    Space: Box,
    Avatar: () => null,
  };

  const icons = new Proxy({}, { get: () => () => null });
  const modules: Record<string, unknown> = {
    react: React,
    antd,
    '@ant-design/icons': icons,
    dayjs,
    'react-router-dom': { useSearchParams: () => [new URLSearchParams(), () => {}] },
    '../utils/projectLabels': labels,
    '../utils/api': {
      default: {
        get: async (url: string) => {
          if (url === '/tasks') {
            calls.getTasks += 1;
            const list = opts.getTasksImpl ? await opts.getTasksImpl() : (opts.tasks ?? []);
            return { data: JSON.parse(JSON.stringify(list)) };
          }
          return { data: [] };
        },
        put: async (url: string, body: any) => {
          calls.put.push({ url, body });
          return opts.putImpl ? opts.putImpl(url, body) : { data: {} };
        },
        post: async () => ({ data: {} }),
        delete: async () => ({ data: {} }),
      },
      __esModule: true,
    },
    '../hooks/useMobile': { default: () => false, __esModule: true },
    '../hooks/useAiDraft': { default: () => ({ isAiDraft: false, warningBanner: null, confirm: async () => null }), __esModule: true },
    '../hooks/usePermission': { default: () => ({ canView: true, canUpdate: opts.canUpdate ?? true, canDelete: true }), __esModule: true },
    '../theme/brand': { brandColors },
    '../components/tasks/TaskKanbanBoard': { default: () => h('div', { 'data-kanban': 'true' }, 'KANBAN_VIEW'), __esModule: true },
  };

  const compiled: any = { exports: {} };
  new Function('module', 'exports', 'require', code)(compiled, compiled.exports, (id: string) => {
    if (!(id in modules)) throw new Error(`Unexpected module import in test: ${id}`);
    return modules[id];
  });

  return { Page: compiled.exports.default as React.ComponentType, getLastTableProps: () => lastTableProps, calls };
}

test('TasksPage: toolbar search/filter, list/kanban toggle, compact columns and empty states', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const g = globalThis as any;
  const prev = { window: g.window, document: g.document, localStorage: g.localStorage, act: g.IS_REACT_ACT_ENVIRONMENT };
  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  try {
    const sampleTasks = [
      {
        id: 1,
        title: 'Thiết kế giao diện công việc',
        status: 'TODO',
        priority: 'HIGH',
        due_date: '2020-01-01T10:00:00.000Z',
        estimated_cost: 500000,
        actual_cost: 450000,
        assignee: null,
        creator: null,
        project: { id: 10, title: 'Dự án Demo 01' },
      },
      {
        id: 2,
        title: 'Kiểm thử luồng duyệt',
        status: 'DONE',
        priority: 'MEDIUM',
        due_date: null,
        estimated_cost: null,
        actual_cost: null,
        assignee: { id: 5, full_name: 'Nhân viên Demo 01' },
        creator: { id: 6, full_name: 'Quản lý Demo 01' },
        project: null,
      },
    ];

    const { Page, getLastTableProps } = await loadTasksPage(sampleTasks);
    const root = createRoot(dom.window.document.getElementById('root')!);

    dom.window.localStorage.setItem('tasks_view_mode', 'kanban');
    dom.window.localStorage.setItem('project_tasks_view_mode', 'list');
    await act(async () => { root.render(h(Page)); });
    await act(async () => { await Promise.resolve(); });

    const doc = dom.window.document;
    assert.ok(doc.querySelector('[data-kanban="true"]'));
    const listBtn = doc.querySelector('button[data-mode="list"]') as HTMLButtonElement;
    await act(async () => { listBtn.click(); });
    assert.equal(dom.window.localStorage.getItem('tasks_view_mode'), 'list');
    const headers = [...doc.querySelectorAll('th')].map((x) => x.textContent || '');
    assert.ok(headers.includes('Hạn chót'));
    assert.ok(!headers.some((x) => x.includes('Reminder')));
    assert.ok(headers.includes('Chi phí'));
    assert.ok(headers.includes('Dự án / Milestone'));
    assert.ok(headers.includes('Mức độ'));
    assert.ok(headers.includes('Trạng thái'));
    assert.equal(getLastTableProps().scroll?.x, 960);

    const bodyText = () => doc.body.textContent || '';
    assert.match(bodyText(), /Chưa giao/);
    assert.match(bodyText(), /Thực tế/);
    assert.match(bodyText(), /Dự toán/);
    assert.ok(doc.querySelector('[data-type="danger"][data-strong="true"]'));

    const searchInput = doc.querySelector('input[aria-label="Tìm công việc"]') as HTMLInputElement;
    assert.ok(searchInput);
    assert.equal(searchInput.placeholder, 'Tìm công việc...');

    const setSearch = async (val: string) => {
      searchInput.value = val;
      searchInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    };

    await act(async () => { await setSearch('không tồn tại'); });
    assert.match(bodyText(), /Không có công việc khớp bộ lọc/);

    await act(async () => { await setSearch('Kiểm thử'); });
    assert.match(bodyText(), /Kiểm thử luồng duyệt/);
    assert.doesNotMatch(bodyText(), /Thiết kế giao diện công việc/);

    await act(async () => { await setSearch(''); });
    const todoFilterBtn = doc.querySelector('button[data-filter-value="TODO"]') as HTMLButtonElement;
    await act(async () => { todoFilterBtn.click(); });
    assert.match(bodyText(), /Thiết kế giao diện công việc/);
    assert.doesNotMatch(bodyText(), /Kiểm thử luồng duyệt/);

    const kanbanBtn = doc.querySelector('button[data-mode="kanban"]') as HTMLButtonElement;
    await act(async () => { kanbanBtn.click(); });
    assert.equal(doc.querySelector('input[aria-label="Tìm công việc"]'), null);
    assert.ok(doc.querySelector('[data-kanban="true"]'));
    assert.equal(dom.window.localStorage.getItem('tasks_view_mode'), 'kanban');
    assert.equal(dom.window.localStorage.getItem('project_tasks_view_mode'), 'list');
    await act(async () => { root.render(h(Page, { key: 'reopened' })); });
    assert.ok(doc.querySelector('[data-kanban="true"]'));

    await act(async () => { root.unmount(); });
  } finally {
    g.window = prev.window;
    g.document = prev.document;
    g.localStorage = prev.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = prev.act;
    if (prev.window === undefined) delete g.window;
    if (prev.document === undefined) delete g.document;
    if (prev.localStorage === undefined) delete g.localStorage;
    dom.window.close();
  }
});

test('TasksPage: without active filters keeps default empty state', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const g = globalThis as any;
  const prev = { window: g.window, document: g.document, localStorage: g.localStorage, act: g.IS_REACT_ACT_ENVIRONMENT };
  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  try {
    const { Page } = await loadTasksPage([]);
    const root = createRoot(dom.window.document.getElementById('root')!);
    await act(async () => { root.render(h(Page)); });
    await act(async () => { await Promise.resolve(); });
    assert.equal(dom.window.document.querySelector('[data-empty="true"]')?.textContent, 'DEFAULT_EMPTY');
    await act(async () => { root.unmount(); });
  } finally {
    g.window = prev.window;
    g.document = prev.document;
    g.localStorage = prev.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = prev.act;
    if (prev.window === undefined) delete g.window;
    if (prev.document === undefined) delete g.document;
    if (prev.localStorage === undefined) delete g.localStorage;
    dom.window.close();
  }
});

test('TasksPage: quick status and modal edit send version, warn + reload on 409 and keep form draft', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const g = globalThis as any;
  const prev = { window: g.window, document: g.document, localStorage: g.localStorage, act: g.IS_REACT_ACT_ENVIRONMENT };
  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  dom.window.localStorage.setItem('user', JSON.stringify({ id: 5 }));

  try {
    let currentTasks = [
      { id: 1, title: 'Việc Demo', status: 'TODO', priority: 'MEDIUM', creator_id: 5, assignee_id: 5, version: 1 },
    ];
    let mode: 'conflict_quick' | 'conflict_modal' | 'ok' = 'conflict_quick';
    const conflictErr = () => {
      const err: any = new Error('Conflict');
      err.response = { status: 409, data: { message: labels.TASK_VERSION_CONFLICT_MESSAGE } };
      return err;
    };

    const { Page, calls } = await loadTasksPage({
      getTasksImpl: () => currentTasks,
      putImpl: async () => {
        if (mode === 'conflict_quick') {
          currentTasks = [{ ...currentTasks[0], status: 'REVIEW', version: 2 }];
          throw conflictErr();
        }
        if (mode === 'conflict_modal') {
          currentTasks = currentTasks[0].version === 2
            ? [{ ...currentTasks[0], title: 'Việc Demo (bản mới)', status: 'DONE', version: 3 }]
            : [{ ...currentTasks[0], status: 'IN_PROGRESS', version: 4 }];
          throw conflictErr();
        }
        return { data: {} };
      },
    });

    const root = createRoot(dom.window.document.getElementById('root')!);
    await act(async () => { root.render(h(Page)); });
    await act(async () => { await Promise.resolve(); });

    const doc = dom.window.document;
    const getBefore = calls.getTasks;
    const statusSelect = doc.querySelector('select[aria-label="Đổi trạng thái công việc"]') as HTMLSelectElement;
    await act(async () => {
      statusSelect.value = 'DONE';
      statusSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    assert.deepEqual(calls.put[0], { url: '/tasks/1', body: { status: 'DONE', version: 1 } });
    assert.equal(calls.warning[0], labels.TASK_VERSION_CONFLICT_MESSAGE);
    assert.equal(calls.error.length, 0);
    assert.equal(calls.getTasks, getBefore + 1);

    mode = 'conflict_modal';
    const editBtn = doc.querySelector('button[aria-label="Sửa công việc"]') as HTMLButtonElement;
    await act(async () => { editBtn.click(); });
    assert.ok(doc.querySelector('[data-modal="task"]'));
    const draft = 'Nội dung đang nhập';
    calls.formValues.title = draft;

    const okBtn = doc.querySelector('[data-modal-ok="true"]') as HTMLButtonElement;
    await act(async () => { okBtn.click(); });
    assert.equal(calls.put[1].url, '/tasks/1');
    assert.equal(calls.put[1].body.version, 2);
    assert.equal(calls.error.length, 0);
    assert.equal(calls.warning.length, 2);
    assert.ok(doc.querySelector('[data-modal="task"]'));
    assert.equal(calls.formValues.title, draft);
    assert.equal(calls.formValues.status, 'DONE');
    assert.ok(doc.querySelector('[role="alert"]')?.textContent?.includes('Tên công việc: Việc Demo (bản mới)'));

    await act(async () => { (doc.querySelector('[data-modal-ok="true"]') as HTMLButtonElement).click(); });
    assert.equal(calls.put[2].url, '/tasks/1');
    assert.equal(calls.put[2].body.version, 3);
    assert.equal(calls.put[2].body.title, draft);
    assert.equal(calls.put[2].body.status, 'DONE');
    assert.equal(calls.formValues.status, 'IN_PROGRESS');
    assert.equal(doc.querySelector('[role="alert"]'), null);
    mode = 'ok';
    await act(async () => { (doc.querySelector('[data-modal-ok="true"]') as HTMLButtonElement).click(); });
    assert.equal(calls.put[3].body.version, 4);
    assert.equal(calls.put[3].body.title, draft);
    assert.equal(calls.put[3].body.status, 'IN_PROGRESS');
    assert.equal(doc.querySelector('[data-modal="task"]'), null);

    await act(async () => { root.unmount(); });
  } finally {
    g.window = prev.window;
    g.document = prev.document;
    g.localStorage = prev.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = prev.act;
    if (prev.window === undefined) delete g.window;
    if (prev.document === undefined) delete g.document;
    if (prev.localStorage === undefined) delete g.localStorage;
    dom.window.close();
  }
});

test('TasksPage: limited assignee edit also sends version', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const g = globalThis as any;
  const prev = { window: g.window, document: g.document, localStorage: g.localStorage, act: g.IS_REACT_ACT_ENVIRONMENT };
  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  dom.window.localStorage.setItem('user', JSON.stringify({ id: 5 }));

  try {
    const { Page, calls } = await loadTasksPage({
      canUpdate: false,
      tasks: [{ id: 1, title: 'Việc giao', status: 'TODO', description: 'Ghi chú', creator_id: 99, assignee_id: 5, version: 4 }],
    });
    const root = createRoot(dom.window.document.getElementById('root')!);
    await act(async () => { root.render(h(Page)); });
    await act(async () => { await Promise.resolve(); });

    const doc = dom.window.document;
    await act(async () => { (doc.querySelector('button[aria-label="Sửa công việc"]') as HTMLButtonElement).click(); });
    await act(async () => { (doc.querySelector('[data-modal-ok="true"]') as HTMLButtonElement).click(); });
    assert.deepEqual(calls.put[0], { url: '/tasks/1', body: { status: 'TODO', description: 'Ghi chú', version: 4 } });

    await act(async () => { root.unmount(); });
  } finally {
    g.window = prev.window;
    g.document = prev.document;
    g.localStorage = prev.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = prev.act;
    if (prev.window === undefined) delete g.window;
    if (prev.document === undefined) delete g.document;
    if (prev.localStorage === undefined) delete g.localStorage;
    dom.window.close();
  }
});

test('TasksPage: failed and late conflict reloads preserve sessions and newer quick updates', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const g = globalThis as any;
  const prev = { window: g.window, document: g.document, localStorage: g.localStorage, act: g.IS_REACT_ACT_ENVIRONMENT };
  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  dom.window.localStorage.setItem('user', JSON.stringify({ id: 5 }));

  try {
    const tasks = [1, 2].map(id => ({ id, title: 'Demo ' + id, status: 'TODO', creator_id: 5, version: 1 }));
    let reads = 0;
    let finishReload!: (rows: any[]) => void;
    let finishPut!: (value: any) => void;
    const { Page, calls } = await loadTasksPage({
      getTasksImpl: async () => {
        reads++;
        if (reads === 2) throw new Error('GET failed');
        if (reads === 3) return new Promise<any[]>(resolve => { finishReload = resolve; });
        return tasks;
      },
      putImpl: async (_, body) => {
        if (body.title) throw { response: { status: 409, data: { message: labels.TASK_VERSION_CONFLICT_MESSAGE } } };
        return new Promise(resolve => { finishPut = resolve; });
      },
    });
    const doc = dom.window.document;
    const root = createRoot(doc.getElementById('root')!);
    await act(async () => { root.render(h(Page)); });
    const edit = (index: number) => (doc.querySelectorAll('button[aria-label="Sửa công việc"]')[index] as HTMLElement).click();
    const save = () => (doc.querySelector('[data-modal-ok]') as HTMLElement).click();
    await act(async () => { edit(0); });
    calls.formValues.title = 'Nháp';
    await act(async () => { save(); });
    assert.match(calls.error[0], /Không tải được bản mới/);
    assert.equal(calls.formValues.title, 'Nháp');
    await act(async () => { save(); });
    assert.equal(calls.put[1].body.version, 1);
    await act(async () => { (doc.querySelector('[data-modal-cancel]') as HTMLElement).click(); });
    const select = () => doc.querySelector('select[aria-label="Đổi trạng thái công việc"]') as HTMLSelectElement;
    const change = () => {
      select().value = 'DONE';
      select().dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    };
    await act(async () => { change(); change(); });
    assert.equal(calls.put.length, 3);
    assert.equal(select().disabled, true);
    await act(async () => { finishPut({ data: { status: 'DONE', version: 3 } }); });
    assert.equal(select().disabled, false);
    await act(async () => { edit(1); });
    calls.formValues.title = 'Nháp khác';
    await act(async () => { finishReload([{ ...tasks[0], version: 2 }, tasks[1]]); });
    assert.equal(calls.formValues.title, 'Nháp khác');
    assert.ok(doc.querySelector('[data-modal="task"]'));
    assert.equal(select().value, 'DONE');
    await act(async () => { (doc.querySelector('[data-modal-cancel]') as HTMLElement).click(); });
    await act(async () => { change(); });
    assert.equal(calls.put[3].body.version, 3);
    await act(async () => { finishPut({ data: { status: 'DONE', version: 4 } }); });
    await act(async () => { root.unmount(); });
  } finally {
    g.window = prev.window;
    g.document = prev.document;
    g.localStorage = prev.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = prev.act;
    if (prev.window === undefined) delete g.window;
    if (prev.document === undefined) delete g.document;
    if (prev.localStorage === undefined) delete g.localStorage;
    dom.window.close();
  }
});
