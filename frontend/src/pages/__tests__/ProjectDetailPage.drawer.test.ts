import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { JSDOM } from 'jsdom';
import dayjs from 'dayjs';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import * as labels from '../../utils/projectLabels.ts';
import * as taskFilters from '../../utils/projectTaskFilters.ts';
import * as projectProgress from '../../utils/projectProgress.ts';
import * as brand from '../../theme/brand.ts';

const { createElement: h } = React;
const Box = ({ children }: React.PropsWithChildren) => h('div', null, children);

type Opts = {
  initialSearch?: string;
  project: any;
  getProjectImpl?: () => any;
  users?: any[];
  canUpdate: boolean;
  putImpl?: (url: string, body: any) => Promise<any>;
};

async function loadPage(opts: Opts) {
  const source = await readFile(new URL('../ProjectDetailPage.tsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });

  let currentSearch = opts.initialSearch || '';
  const calls = {
    getProject: 0,
    put: [] as Array<{ url: string; body: any }>,
    success: [] as string[],
    error: [] as string[],
    warning: [] as string[],
    formValues: {} as Record<string, any>,
  };

  const useSearchParams = () => {
    const [sp, setSp] = React.useState(() => new URLSearchParams(currentSearch));
    const update = (next: any) => {
      const resolved = typeof next === 'function' ? next(sp) : next;
      const nextSp = new URLSearchParams(resolved);
      currentSearch = nextSp.toString();
      setSp(nextSp);
    };
    return [sp, update] as const;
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
  const Input: any = () => null;
  Input.TextArea = () => null;

  const Select: any = ({ value, onChange, allowClear, 'aria-label': ariaLabel, options, placeholder, children }: any) =>
    h(
      'select',
      {
        value: value === undefined || value === null ? '' : String(value),
        'aria-label': ariaLabel,
        'data-placeholder': placeholder,
        onChange: (e: any) => {
          const raw = e.currentTarget.value;
          onChange?.(raw === '' ? undefined : raw);
        },
      },
      h('option', { value: '', disabled: !allowClear }, placeholder ?? '--'),
      options ? options.map((o: any) => h('option', { key: String(o.value), value: String(o.value) }, o.label)) : children,
    );
  Select.Option = ({ value }: any) => h('option', { value: String(value) }, String(value));

  const DatePicker = ({ value, onChange, placeholder, 'aria-label': ariaLabel }: any) =>
    h('input', {
      'aria-label': ariaLabel,
      placeholder,
      'data-value': value ? value.toISOString() : '',
      onChange: () => {},
      onInput: (e: any) => {
        const v = e.currentTarget.value;
        onChange?.(v ? dayjs(v) : null);
      },
    });

  const Table = ({ dataSource = [], columns = [] }: any) =>
    h(
      'table',
      null,
      h(
        'tbody',
        null,
        dataSource.map((row: any) =>
          h(
            'tr',
            { key: row.id, 'data-task-id': String(row.id) },
            columns.map((c: any, idx: number) =>
              h('td', { key: c.key || c.dataIndex || idx }, c.render ? (c.dataIndex ? c.render(row[c.dataIndex], row) : c.render(row)) : row[c.dataIndex]),
            ),
          ),
        ),
      ),
    );

  const Drawer = ({ open, onClose, title, footer, children }: any) =>
    open
      ? h('aside', { 'data-drawer': 'task' }, h('h3', null, title), h('button', { type: 'button', 'data-drawer-close': 'true', onClick: onClose }, 'x'), children, footer)
      : null;

  const Avatar: any = Box;
  const Descriptions: any = ({ children, extra }: any) => h('div', null, extra, children);
  Descriptions.Item = Box;

  const antd = {
    Alert: ({ description }: any) => h('div', { role: 'alert' }, description),
    Card: Box,
    Table,
    Button: ({ children, onClick, 'aria-label': ariaLabel, 'data-task-edit': dte }: any) =>
      h('button', { type: 'button', 'aria-label': ariaLabel, 'data-task-edit': dte, onClick }, children),
    Tag: ({ children }: any) => h('span', null, children),
    Tabs: ({ items }: any) => h('div', null, items.map((i: any) => h('section', { key: i.key }, i.children))),
    Descriptions,
    Modal: () => null,
    Drawer,
    Form,
    Input,
    DatePicker,
    message: {
      success: (m: string) => calls.success.push(m),
      error: (m: string) => calls.error.push(m),
      warning: (m: string) => calls.warning.push(m),
    },
    Row: Box,
    Col: Box,
    Progress: () => null,
    Select,
    Typography: { Title: Box, Text: Box },
    Space: Box,
    Avatar,
    Tooltip: Box,
    Popconfirm: Box,
    Segmented: () => null,
    Grid: { useBreakpoint: () => ({ md: true }) },
  };

  const api = {
    get: async (url: string) => {
      const m = url.match(/^\/projects\/([^/]+)(\/cost-summary)?$/);
      if (m && !m[2]) {
        calls.getProject += 1;
        const proj = opts.getProjectImpl ? opts.getProjectImpl() : opts.project;
        return { data: JSON.parse(JSON.stringify(proj)) };
      }
      if (url === '/lookups/users') return { data: opts.users ?? [] };
      if (url === '/tasks/timers/running') return { data: [] };
      return { data: url.includes('cost-summary') ? null : [] };
    },
    put: async (url: string, body: any) => {
      calls.put.push({ url, body });
      return opts.putImpl ? opts.putImpl(url, body) : { data: {} };
    },
    post: async () => ({ data: {} }),
    delete: async () => ({ data: {} }),
  };

  const modules: Record<string, unknown> = {
    react: React,
    antd,
    '@ant-design/icons': new Proxy({}, { get: () => () => null }),
    dayjs,
    'react-router-dom': { useParams: () => ({ id: String(opts.project.id) }), useNavigate: () => () => {}, useSearchParams },
    '../utils/projectLabels': labels,
    '../utils/optionSearch': await import('../../utils/optionSearch.ts'),
    '../utils/projectTaskFilters': taskFilters,
    '../utils/projectProgress': projectProgress,
    '../theme/brand': brand,
    '../utils/api': { default: api, __esModule: true },
    '../components/TaskTimer': { default: () => null, __esModule: true },
    '../components/ProjectGantt': { default: () => null, __esModule: true },
    '../components/tasks/TaskKanbanBoard': { default: () => null, __esModule: true },
    '../hooks/useMobile': { default: () => false, __esModule: true },
    '../hooks/usePermission': {
      default: () => ({ canCreate: opts.canUpdate, canUpdate: opts.canUpdate, canDelete: opts.canUpdate, canView: true }),
      __esModule: true,
    },
  };

  const compiled: any = { exports: {} };
  new Function('module', 'exports', 'require', code)(compiled, compiled.exports, (id: string) => {
    if (!(id in modules)) throw new Error(`Unexpected module import in test: ${id}`);
    return modules[id];
  });
  return { Page: compiled.exports.default as React.ComponentType, getSearch: () => currentSearch, calls };
}

async function withDom(userId: number, fn: (ctx: { dom: JSDOM; doc: Document; mount: (p: React.ComponentType) => Promise<() => Promise<void>> }) => Promise<void>) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const g = globalThis as any;
  const prev = { window: g.window, document: g.document, localStorage: g.localStorage, act: g.IS_REACT_ACT_ENVIRONMENT };
  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  dom.window.localStorage.setItem('user', JSON.stringify({ id: userId }));
  try {
    await fn({
      dom,
      doc: dom.window.document,
      mount: async (Page) => {
        const root = createRoot(dom.window.document.getElementById('root')!);
        await act(async () => { root.render(h(Page)); });
        return async () => { await act(async () => { root.unmount(); }); };
      },
    });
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
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const users = [
  { id: 7, full_name: 'Người dùng Demo 07' },
  { id: 8, full_name: 'Người dùng Demo 08' },
];
const baseProject = () => ({
  id: 60,
  title: 'Dự án Demo',
  status: 'ACTIVE',
  milestones: [],
  members: [],
  tasks: [
    { id: 1, title: 'Việc 1', status: 'TODO', creator_id: 5, assignee_id: null, assignee: null, due_date: null },
    { id: 2, title: 'Việc 2', status: 'TODO', creator_id: 5, assignee_id: 8, assignee: users[1], due_date: '2026-01-10T00:00:00.000Z' },
  ],
});

test('deep link ?task= opens drawer, keeps filters, and closing returns focus to the row edit button', async () => {
  await withDom(5, async ({ dom, doc, mount }) => {
    const loaded = await loadPage({ initialSearch: 'task=2&q=Vi%E1%BB%87c', project: baseProject(), users, canUpdate: true });
    const unmount = await mount(loaded.Page);

    assert.ok(doc.querySelector('[data-drawer="task"]'), 'drawer opened from deep link');
    assert.match(doc.querySelector('[data-drawer="task"] h3')?.textContent || '', /Chi tiết công việc/);

    await act(async () => { (doc.querySelector('[data-drawer-close]') as HTMLElement).click(); });
    await act(async () => { await sleep(10); });

    assert.equal(doc.querySelector('[data-drawer="task"]'), null);
    const sp = new URLSearchParams(loaded.getSearch());
    assert.equal(sp.has('task'), false);
    assert.equal(sp.get('q'), 'Việc');
    assert.equal(doc.activeElement, doc.querySelector('[data-task-edit="2"]'));

    // Mở bằng nút trên dòng: URL có ?task=, đóng thì trả focus đúng nút đã bấm.
    const btn = doc.querySelector('[data-task-edit="1"]') as HTMLElement;
    btn.focus();
    await act(async () => { btn.click(); });
    assert.equal(new URLSearchParams(loaded.getSearch()).get('task'), '1');
    assert.ok(doc.querySelector('[data-drawer="task"]'));
    await act(async () => { (doc.querySelector('[data-drawer-close]') as HTMLElement).click(); });
    await act(async () => { await sleep(10); });
    assert.equal(doc.activeElement, btn);
    void dom;
    await unmount();
  });
});

test('deep link with unknown id or without permission warns and removes ?task=', async () => {
  await withDom(5, async ({ doc, mount }) => {
    const loaded = await loadPage({ initialSearch: 'task=999&status=TODO', project: baseProject(), users, canUpdate: true });
    const unmount = await mount(loaded.Page);
    assert.equal(doc.querySelector('[data-drawer="task"]'), null);
    assert.equal(loaded.calls.warning.length, 1);
    const sp = new URLSearchParams(loaded.getSearch());
    assert.equal(sp.has('task'), false);
    assert.equal(sp.get('status'), 'TODO');
    await unmount();
  });
  await withDom(99, async ({ doc, mount }) => {
    const loaded = await loadPage({ initialSearch: 'task=1', project: baseProject(), users, canUpdate: false });
    const unmount = await mount(loaded.Page);
    assert.equal(doc.querySelector('[data-drawer="task"]'), null);
    assert.equal(loaded.calls.warning.length, 1);
    assert.equal(new URLSearchParams(loaded.getSearch()).has('task'), false);
    await unmount();
  });
});

test('clearing the assignee sends null and displays Chưa giao after refresh', async () => {
  await withDom(5, async ({ doc, dom, mount }) => {
    const project = baseProject();
    const loaded = await loadPage({
      project, users, canUpdate: true,
      putImpl: async (_, body) => {
        Object.assign(project.tasks[1], body, { assignee: null });
        return { data: project.tasks[1] };
      },
    });
    const unmount = await mount(loaded.Page);
    const select = () => doc.querySelector<HTMLSelectElement>('tr[data-task-id="2"] select[aria-label="Gán người phụ trách"]')!;
    assert.equal(select().value, '8');
    assert.equal(select().options[0].disabled, false);
    await act(async () => {
      select().value = '';
      select().dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    assert.deepEqual(loaded.calls.put, [{ url: '/tasks/2', body: { assignee_id: null } }]);
    assert.equal(select().selectedOptions[0].textContent, 'Chưa giao');
    await unmount();
  });
});

test('quick edit assignee and due date call PUT /tasks/:id and revert with a message on failure', async () => {
  await withDom(5, async ({ doc, dom, mount }) => {
    const loaded = await loadPage({ project: baseProject(), users, canUpdate: true });
    const unmount = await mount(loaded.Page);

    const row1 = doc.querySelector('tr[data-task-id="1"]')!;
    const assignee = row1.querySelector('select[aria-label="Gán người phụ trách"]') as HTMLSelectElement;
    const due = row1.querySelector('input[aria-label="Đặt hạn công việc"]') as HTMLInputElement;
    assert.equal(assignee.getAttribute('data-placeholder'), 'Chưa giao');
    assert.equal(due.getAttribute('placeholder'), '+ Đặt hạn');

    await act(async () => {
      assignee.value = '7';
      assignee.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    assert.deepEqual(loaded.calls.put[0], { url: '/tasks/1', body: { assignee_id: 7 } });

    await act(async () => {
      due.value = '2026-03-05T00:00:00.000Z';
      due.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
    assert.equal(loaded.calls.put[1].url, '/tasks/1');
    assert.equal(loaded.calls.put[1].body.due_date, '2026-03-05T00:00:00.000Z');
    await unmount();
  });

  await withDom(5, async ({ doc, dom, mount }) => {
    const loaded = await loadPage({
      project: baseProject(),
      users,
      canUpdate: true,
      putImpl: async () => { throw new Error('boom'); },
    });
    const unmount = await mount(loaded.Page);
    const row2 = () => doc.querySelector('tr[data-task-id="2"]')!;
    const select = () => row2().querySelector('select[aria-label="Gán người phụ trách"]') as HTMLSelectElement;
    assert.equal(select().value, '8');
    await act(async () => {
      select().value = '7';
      select().dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(loaded.calls.error.length, 1);
    assert.equal(select().value, '8', 'assignee reverted');

    const dueInput = () => row2().querySelector('input[aria-label="Đặt hạn công việc"]') as HTMLInputElement;
    const oldDue = dueInput().getAttribute('data-value');
    await act(async () => {
      dueInput().value = '2026-05-05T00:00:00.000Z';
      dueInput().dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    });
    assert.equal(loaded.calls.error.length, 2);
    assert.equal(dueInput().getAttribute('data-value'), oldDue, 'due date reverted');
    await unmount();
  });
});

test('read-only viewer sees "Chưa giao" text and no quick-edit controls', async () => {
  await withDom(99, async ({ doc, mount }) => {
    const loaded = await loadPage({ project: baseProject(), users, canUpdate: false });
    const unmount = await mount(loaded.Page);
    assert.equal(doc.querySelector('select[aria-label="Gán người phụ trách"]'), null);
    assert.equal(doc.querySelector('input[aria-label="Đặt hạn công việc"]'), null);
    assert.equal(doc.querySelector('[data-task-edit]'), null);
    assert.match(doc.querySelector('tr[data-task-id="1"]')?.textContent || '', /Chưa giao/);
    await unmount();
  });
});

test('quick edit and task drawer send version and warn + reload on 409 conflict', async () => {
  await withDom(5, async ({ doc, dom, mount }) => {
    let currentProj: any = {
      ...baseProject(),
      tasks: [
        { id: 1, title: 'Việc 1', status: 'TODO', creator_id: 5, assignee_id: null, assignee: null, due_date: null, version: 1 },
      ],
    };
    const conflictErr = () => {
      const err: any = new Error('Conflict');
      err.response = { status: 409, data: { message: 'Việc này vừa được người khác sửa. Tải lại để xem bản mới nhất.' } };
      return err;
    };
    let mode: 'conflict_quick' | 'conflict_drawer' | 'ok' = 'conflict_quick';
    const loaded = await loadPage({
      project: currentProj,
      getProjectImpl: () => currentProj,
      users,
      canUpdate: true,
      putImpl: async () => {
        if (mode === 'conflict_quick') {
          currentProj = {
            ...currentProj,
            tasks: [{ ...currentProj.tasks[0], status: 'REVIEW', assignee_id: 8, assignee: users[1], version: 2 }],
          };
          throw conflictErr();
        }
        if (mode === 'conflict_drawer') {
          currentProj = {
            ...currentProj,
            tasks: [{ ...currentProj.tasks[0], title: 'Việc 1 (bản mới)', status: 'DONE', version: 3 }],
          };
          throw conflictErr();
        }
        return { data: {} };
      },
    });
    const unmount = await mount(loaded.Page);
    const getCountBefore = loaded.calls.getProject;

    const statusSelect = doc.querySelector('tr[data-task-id="1"] select[aria-label="Đổi trạng thái công việc"]') as HTMLSelectElement;
    await act(async () => {
      statusSelect.value = 'DONE';
      statusSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    assert.deepEqual(loaded.calls.put[0], { url: '/tasks/1', body: { status: 'DONE', version: 1 } });
    assert.equal(loaded.calls.warning[0], 'Việc này vừa được người khác sửa. Tải lại để xem bản mới nhất.');
    assert.equal(loaded.calls.error.length, 0);
    assert.equal(loaded.calls.getProject, getCountBefore + 1);

    // Giữ bản nháp khi gặp 409, dùng version mới khi lưu lại.
    mode = 'conflict_drawer';
    await act(async () => { (doc.querySelector('[data-task-edit="1"]') as HTMLElement).click(); });
    assert.ok(doc.querySelector('[data-drawer="task"]'));
    const draft = 'Tiêu đề đang nhập';
    loaded.calls.formValues.title = draft;

    const saveBtn = Array.from(doc.querySelectorAll('[data-drawer="task"] button')).find((b) => b.textContent === 'Lưu') as HTMLElement;
    await act(async () => { saveBtn.click(); });
    assert.equal(loaded.calls.put[1].url, '/tasks/1');
    assert.equal(loaded.calls.put[1].body.version, 2);
    assert.equal(loaded.calls.warning.length, 2);
    assert.equal(loaded.calls.error.length, 0);
    assert.ok(doc.querySelector('[data-drawer="task"]'), 'drawer remains open with latest task version');
    assert.equal(loaded.calls.warning[1], 'Việc này vừa được người khác sửa. Đã tải bản mới nhất; nội dung bạn đang nhập vẫn giữ, kiểm tra rồi lưu lại.');
    assert.equal(loaded.calls.formValues.title, draft);
    assert.equal(loaded.calls.formValues.status, 'DONE');
    assert.ok(doc.querySelector('[role="alert"]')?.textContent?.includes('Tên công việc: Việc 1 (bản mới)'));

    mode = 'ok';
    await act(async () => { saveBtn.click(); });
    assert.equal(loaded.calls.put[2].url, '/tasks/1');
    assert.equal(loaded.calls.put[2].body.version, 3);
    assert.equal(loaded.calls.put[2].body.title, draft);
    assert.equal(loaded.calls.put[2].body.status, 'DONE');
    assert.equal(doc.querySelector('[data-drawer="task"]'), null);
    await unmount();
  });
});
