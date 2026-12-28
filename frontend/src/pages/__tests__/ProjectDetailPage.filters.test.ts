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
import * as brand from '../../theme/brand.ts';

const { createElement: h } = React;
const Box = ({ children }: React.PropsWithChildren) => h('div', null, children);

async function loadProjectDetailPage(opts: {
  routeId: { v: string };
  initialSearch?: string;
  projectsById: Record<string, any>;
}) {
  const source = await readFile(new URL('../ProjectDetailPage.tsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });

  let currentSearch = opts.initialSearch || '';
  const searchHistory: string[] = [];
  let lastActiveTab = '';

  const useSearchParams = () => {
    const [sp, setSp] = React.useState(() => new URLSearchParams(currentSearch));
    const update = (next: any) => {
      const resolved = typeof next === 'function' ? next(sp) : next;
      const nextSp = new URLSearchParams(resolved);
      currentSearch = nextSp.toString();
      searchHistory.push(currentSearch);
      setSp(nextSp);
    };
    return [sp, update] as const;
  };

  const Form: any = ({ children }: any) => h('form', null, children);
  Form.Item = Box;
  Form.useForm = () => [{ setFieldsValue() {}, resetFields() {}, submit() {} }];

  const Input: any = ({ value, onChange, placeholder, 'aria-label': ariaLabel }: any) =>
    h('input', {
      value: value ?? '',
      placeholder,
      'aria-label': ariaLabel,
      onChange: () => {},
      onInput: (e: any) => onChange?.({ target: { value: e.currentTarget.value } }),
    });
  Input.TextArea = () => null;

  const Select: any = ({ value, onChange, 'aria-label': ariaLabel, options, children }: any) =>
    h(
      'select',
      {
        value: value === undefined ? '' : String(value),
        'aria-label': ariaLabel,
        onChange: (e: any) => {
          const raw = e.currentTarget.value;
          onChange?.(raw === '' ? undefined : raw);
        },
      },
      h('option', { value: '' }, '--'),
      options
        ? options.map((opt: any) => h('option', { key: String(opt.value), value: String(opt.value) }, opt.label))
        : children,
    );
  Select.Option = ({ value }: any) => h('option', { value: String(value) }, String(value));

  const Tabs = ({ activeKey, items }: any) => {
    lastActiveTab = activeKey;
    return h('div', { 'data-active-tab': activeKey }, items.map((i: any) => h('section', { key: i.key, id: i.key }, i.children)));
  };

  const Table = ({ dataSource = [], columns = [], locale }: any) => {
    if (!dataSource.length) {
      return h('div', { 'data-empty': 'table' }, locale?.emptyText || 'EMPTY');
    }
    return h(
      'table',
      null,
      h(
        'tbody',
        null,
        dataSource.map((row: any) =>
          h(
            'tr',
            { key: row.id, 'data-task-id': String(row.id) },
            columns.map((c: any, idx: number) => {
              const val = c.dataIndex ? row[c.dataIndex] : row;
              return h('td', { key: c.key || c.dataIndex || idx }, c.render ? (c.dataIndex ? c.render(val, row) : c.render(row)) : val);
            }),
          ),
        ),
      ),
    );
  };

  const Segmented = ({ value, options, onChange }: any) =>
    h(
      'div',
      { 'data-segmented': 'true', 'data-view': value },
      options.map((opt: any) =>
        h(
          'button',
          { key: opt.value, type: 'button', 'data-mode': opt.value, onClick: () => onChange?.(opt.value) },
          opt.label,
        ),
      ),
    );

  const Avatar: any = Box;
  Avatar.Group = Box;
  const Descriptions: any = ({ children, extra }: any) => h('div', null, extra, children);
  Descriptions.Item = Box;

  const antd = {
    Card: Box,
    Table,
    Button: ({ children, onClick, 'aria-label': ariaLabel }: any) =>
      h('button', { type: 'button', 'aria-label': ariaLabel, onClick }, children),
    Tag: ({ children }: any) => h('span', null, children),
    Tabs,
    Descriptions,
    Modal: () => null,
    Form,
    Input,
    DatePicker: () => null,
    message: { success() {}, error() {} },
    Row: Box,
    Col: Box,
    Progress: () => null,
    Select,
    Typography: { Title: Box, Text: Box },
    Space: Box,
    Avatar,
    Tooltip: Box,
    Popconfirm: Box,
    Segmented,
  };

  const api = {
    get: async (url: string) => {
      const m = url.match(/^\/projects\/([^/]+)(\/cost-summary)?$/);
      if (m && !m[2]) return { data: opts.projectsById[m[1]] };
      if (url === '/tasks/timers/running') return { data: [] };
      return { data: url.includes('cost-summary') ? null : [] };
    },
    put: async () => ({ data: {} }),
    post: async () => ({ data: {} }),
    delete: async () => ({ data: {} }),
  };

  const modules: Record<string, unknown> = {
    react: React,
    antd,
    '@ant-design/icons': new Proxy({}, { get: () => () => null }),
    dayjs,
    'react-router-dom': {
      useParams: () => ({ id: opts.routeId.v }),
      useNavigate: () => () => {},
      useSearchParams,
    },
    '../utils/projectLabels': labels,
    '../utils/projectTaskFilters': taskFilters,
    '../theme/brand': brand,
    '../utils/api': { default: api, __esModule: true },
    '../components/TaskTimer': { default: () => null, __esModule: true },
    '../components/ProjectGantt': { default: () => null, __esModule: true },
    '../components/tasks/TaskKanbanBoard': {
      default: ({ tasks }: any) =>
        h('div', { 'data-kanban': 'true' }, tasks.map((t: any) => h('div', { key: t.id, 'data-kanban-task': String(t.id) }, t.title))),
      __esModule: true,
    },
    '../hooks/useMobile': { default: () => false, __esModule: true },
    '../hooks/usePermission': { default: () => ({ canCreate: true, canUpdate: true, canDelete: true, canView: true }), __esModule: true },
  };

  const compiled: any = { exports: {} };
  new Function('module', 'exports', 'require', code)(compiled, compiled.exports, (id: string) => {
    if (!(id in modules)) throw new Error(`Unexpected module import in test: ${id}`);
    return modules[id];
  });

  return {
    Page: compiled.exports.default as React.ComponentType,
    getSearch: () => currentSearch,
    getSearchHistory: () => searchHistory,
    getActiveTab: () => lastActiveTab,
  };
}

test('projectTaskFilters helpers parse, serialize, filter and group correctly', () => {
  const sp = new URLSearchParams('q=API&status=IN_PROGRESS&assignee=7&view=kanban&group=status&other=1');
  const parsed = taskFilters.parseProjectTaskFilters(sp, 'list');
  assert.deepEqual(parsed, {
    q: 'API',
    status: 'IN_PROGRESS',
    assignee: 7,
    view: 'kanban',
    group: 'status',
  });

  const updated = taskFilters.applyProjectTaskFiltersToSearchParams(sp, {
    q: '',
    status: undefined,
    assignee: 'none',
    view: 'list',
    group: 'assignee',
  });
  assert.equal(updated.get('other'), '1');
  assert.equal(updated.has('q'), false);
  assert.equal(updated.has('status'), false);
  assert.equal(updated.get('assignee'), 'none');
  assert.equal(updated.get('view'), 'list');
  assert.equal(updated.get('group'), 'assignee');

  const cleared = taskFilters.clearProjectTaskFilterSearchParams(updated);
  assert.equal(cleared.toString(), 'other=1');
});

test('ProjectDetailPage persists filters/view/group in URL, groups only in list mode, and resets on project switch', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const g = globalThis as any;
  const prev = { window: g.window, document: g.document, localStorage: g.localStorage, act: g.IS_REACT_ACT_ENVIRONMENT };
  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  try {
    const projectsById = {
      '10': {
        id: 10,
        title: 'Dự án Demo 10',
        milestones: [],
        members: [],
        tasks: [
          { id: 1, title: 'Thiết kế API', status: 'TODO', assignee_id: 5, assignee: { id: 5, full_name: 'Lê Demo B' } },
          { id: 2, title: 'Kiểm thử API', status: 'IN_PROGRESS', assignee_id: 6, assignee: { id: 6, full_name: 'An Demo A' } },
          { id: 3, title: 'Triển khai UI', status: 'DONE', assignee_id: null, assignee: null },
        ],
      },
      '20': {
        id: 20,
        title: 'Dự án Demo 20',
        milestones: [],
        members: [],
        tasks: [
          { id: 4, title: 'Việc dự án 20', status: 'TODO', assignee_id: null, assignee: null },
        ],
      },
    };

    const routeId = { v: '10' };
    const { Page, getSearch, getActiveTab } = await loadProjectDetailPage({
      routeId,
      initialSearch: 'q=API&status=IN_PROGRESS&assignee=6&view=list&group=status',
      projectsById,
    });
    const root = createRoot(dom.window.document.getElementById('root')!);

    // Reopening link restores filters, view, groupBy and opens tasks tab
    await act(async () => { root.render(h(Page)); });
    const doc = dom.window.document;
    assert.equal(getActiveTab(), 'tasks');
    const searchInput = doc.querySelector('input[aria-label="Tìm công việc"]') as HTMLInputElement;
    const statusSelect = doc.querySelector('select[aria-label="Lọc theo trạng thái"]') as HTMLSelectElement;
    const assigneeSelect = doc.querySelector('select[aria-label="Lọc theo người phụ trách"]') as HTMLSelectElement;
    const groupSelect = doc.querySelector('select[aria-label="Nhóm theo"]') as HTMLSelectElement;
    assert.equal(searchInput.value, 'API');
    assert.equal(statusSelect.value, 'IN_PROGRESS');
    assert.equal(assigneeSelect.value, '6');
    assert.equal(groupSelect.value, 'status');

    // Only task 2 matches all 3 filters and is rendered inside IN_PROGRESS group
    assert.deepEqual(
      [...doc.querySelectorAll('tr[data-task-id]')].map((r) => r.getAttribute('data-task-id')),
      ['2'],
    );
    assert.ok(doc.querySelector('[data-task-group="IN_PROGRESS"]'));

    // Clear filters and switch groupBy to assignee -> shows all 3 tasks grouped by assignee ('An Demo A', 'Lê Demo B', 'Chưa giao')
    const setSelect = async (el: HTMLSelectElement, val: string) => {
      el.value = val;
      const key = Object.keys(el).find((k) => k.startsWith('__reactProps'));
      await act(async () => {
        (el as any)[key!].onChange({ currentTarget: { value: val }, target: { value: val } });
      });
    };
    const setInput = async (el: HTMLInputElement, val: string) => {
      el.value = val;
      await act(async () => {
        el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      });
    };

    await setInput(searchInput, '');
    await setSelect(statusSelect, '');
    await setSelect(assigneeSelect, '');
    await setSelect(groupSelect, 'assignee');

    const groupKeys = [...doc.querySelectorAll('[data-task-group]')].map((n) => n.getAttribute('data-task-group'));
    assert.deepEqual(groupKeys, ['6', '5', 'unassigned']);
    const spAfterGroup = new URLSearchParams(getSearch());
    assert.equal(spAfterGroup.get('group'), 'assignee');
    assert.equal(spAfterGroup.has('q'), false);
    assert.equal(spAfterGroup.has('status'), false);
    assert.equal(spAfterGroup.has('assignee'), false);
    assert.equal(spAfterGroup.get('view'), 'list');

    // Switch to Kanban -> "Nhóm theo" select is hidden (list-only) and URL stores view=kanban
    const kanbanBtn = doc.querySelector('button[data-mode="kanban"]') as HTMLButtonElement;
    await act(async () => { kanbanBtn.click(); });
    assert.equal(doc.querySelector('select[aria-label="Nhóm theo"]'), null);
    assert.ok(doc.querySelector('[data-kanban="true"]'));
    assert.equal(new URLSearchParams(getSearch()).get('view'), 'kanban');

    // Switch back to list & set a search filter, then switch project -> filters & URL params reset
    const listBtn = doc.querySelector('button[data-mode="list"]') as HTMLButtonElement;
    await act(async () => { listBtn.click(); });
    await setInput(doc.querySelector('input[aria-label="Tìm công việc"]') as HTMLInputElement, 'API');
    assert.equal(new URLSearchParams(getSearch()).get('q'), 'API');

    routeId.v = '20';
    await act(async () => { root.render(h(Page)); });
    assert.equal(getActiveTab(), 'overview');
    assert.equal(new URLSearchParams(getSearch()).toString(), '');
    assert.equal((doc.querySelector('input[aria-label="Tìm công việc"]') as HTMLInputElement).value, '');
    assert.equal((doc.querySelector('select[aria-label="Nhóm theo"]') as HTMLSelectElement).value, 'none');
    assert.deepEqual(
      [...doc.querySelectorAll('tr[data-task-id]')].map((r) => r.getAttribute('data-task-id')),
      ['4'],
    );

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
