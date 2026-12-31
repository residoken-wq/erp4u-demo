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

async function loadProjectDetailPage(opts: {
  routeId: { v: string };
  initialSearch?: string;
  projectsById: Record<string, any>;
  breakpoints?: Record<string, boolean>;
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

  const Table = ({ dataSource = [], columns = [], locale, pagination, onChange }: any) => {
    const isPaged = pagination !== false;
    const pageSize = isPaged ? (pagination?.pageSize ?? 10) : dataSource.length || 10;
    const current = isPaged ? (pagination?.current ?? 1) : 1;
    const total = dataSource.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const pagedRows = isPaged ? dataSource.slice((current - 1) * pageSize, current * pageSize) : dataSource;
    const showPagination = isPaged && total > 0 && !(pagination?.hideOnSinglePage && totalPages <= 1);

    const header = h(
      'thead',
      null,
      h(
        'tr',
        null,
        columns.map((c: any, idx: number) => {
          const colKey = String(c.key || c.dataIndex || idx);
          const thProps: Record<string, any> = {
            key: colKey,
            'data-col-key': colKey,
            'data-width': c.width != null ? String(c.width) : '',
            'data-fixed': c.fixed ? String(c.fixed) : '',
          };
          if (!c.sorter) return h('th', thProps, c.title);
          return h(
            'th',
            thProps,
            h(
              'button',
              {
                type: 'button',
                'data-sort-col': colKey,
                'data-sort-order': c.sortOrder || '',
                onClick: () => {
                  const nextOrder =
                    c.sortOrder === 'ascend' ? 'descend' : c.sortOrder === 'descend' ? undefined : 'ascend';
                  onChange?.(
                    { current, pageSize },
                    {},
                    { columnKey: colKey, field: c.dataIndex || colKey, order: nextOrder },
                    { action: 'sort', currentDataSource: dataSource },
                  );
                },
              },
              c.title,
            ),
          );
        }),
      ),
    );

    if (!dataSource.length) {
      return h('div', { 'data-empty': 'table' }, locale?.emptyText || 'EMPTY');
    }

    return h(
      'div',
      null,
      h(
        'table',
        null,
        header,
        h(
          'tbody',
          null,
          pagedRows.map((row: any) =>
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
      ),
      showPagination
        ? h(
            'div',
            {
              'data-pagination': 'true',
              'data-current': String(current),
              'data-total': String(total),
              'data-page-size': String(pageSize),
            },
            Array.from({ length: totalPages }, (_, i) => i + 1).map((p) =>
              h(
                'button',
                {
                  key: p,
                  type: 'button',
                  'data-page': String(p),
                  onClick: () => {
                    pagination?.onChange?.(p, pageSize);
                    onChange?.({ current: p, pageSize }, {}, {}, { action: 'paginate', currentDataSource: dataSource });
                  },
                },
                String(p),
              ),
            ),
          )
        : null,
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
    Modal: () => null, Drawer: () => null,
    Form,
    Input,
    DatePicker: () => null,
    message: { success() {}, error() {} },
    Row: Box,
    Col: Box,
    Progress: ({ percent }: any) => h('div', { 'data-progress': String(percent) }),
    Select,
    Typography: { Title: Box, Text: Box },
    Space: Box,
    Avatar,
    Tooltip: Box,
    Popconfirm: Box,
    Segmented,
    Grid: { useBreakpoint: () => opts.breakpoints ?? { md: true } },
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
    '../utils/optionSearch': await import('../../utils/optionSearch.ts'),
    '../utils/projectTaskFilters': taskFilters,
    '../utils/projectProgress': projectProgress,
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

test('projectTaskFilters helpers parse, serialize, filter, sort and group correctly', () => {
  const sp = new URLSearchParams('q=API&status=IN_PROGRESS&assignee=7&view=kanban&group=status&sort=due:desc&other=1');
  const parsed = taskFilters.parseProjectTaskFilters(sp, 'list');
  assert.deepEqual(parsed, {
    q: 'API',
    status: 'IN_PROGRESS',
    assignee: 7,
    view: 'kanban',
    group: 'status',
    sortField: 'due',
    sortOrder: 'descend',
  });

  const invalidSort = taskFilters.parseProjectTaskFilters(new URLSearchParams('sort=unknown:asc'), 'list');
  assert.equal(invalidSort.sortField, undefined);
  assert.equal(invalidSort.sortOrder, undefined);

  const updated = taskFilters.applyProjectTaskFiltersToSearchParams(sp, {
    q: '',
    status: undefined,
    assignee: 'none',
    view: 'list',
    group: 'assignee',
    sortField: 'title',
    sortOrder: 'ascend',
  });
  assert.equal(updated.get('other'), '1');
  assert.equal(updated.has('q'), false);
  assert.equal(updated.has('status'), false);
  assert.equal(updated.get('assignee'), 'none');
  assert.equal(updated.get('view'), 'list');
  assert.equal(updated.get('group'), 'assignee');
  assert.equal(updated.get('sort'), 'title:asc');

  const cleared = taskFilters.clearProjectTaskFilterSearchParams(updated);
  assert.equal(cleared.toString(), 'other=1');

  const sampleTasks = [
    { id: 1, title: 'Beta', due_date: '2026-05-10' },
    { id: 2, title: 'Alpha', due_date: null },
    { id: 3, title: 'Gamma', due_date: '2026-05-01' },
  ];
  assert.deepEqual(
    taskFilters.sortProjectTasks(sampleTasks, 'title', 'ascend').map((t) => t.id),
    [2, 1, 3],
  );
  assert.deepEqual(
    taskFilters.sortProjectTasks(sampleTasks, 'due', 'ascend').map((t) => t.id),
    [3, 1, 2],
  );
  assert.deepEqual(
    taskFilters.sortProjectTasks(sampleTasks, 'due', 'descend').map((t) => t.id),
    [1, 3, 2],
  );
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

test('ProjectDetailPage keeps sort across group switches, syncs sort across groups, and paginates groups > 10 tasks', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const g = globalThis as any;
  const prev = { window: g.window, document: g.document, localStorage: g.localStorage, act: g.IS_REACT_ACT_ENVIRONMENT };
  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  try {
    const todoTasks = Array.from({ length: 12 }, (_, idx) => {
      const n = idx + 1;
      const padded = String(n).padStart(2, '0');
      const day = String(25 - n).padStart(2, '0');
      return {
        id: n,
        title: `Task ${padded}`,
        status: 'TODO',
        due_date: `2026-06-${day}`,
        assignee_id: 5,
        assignee: { id: 5, full_name: 'An Demo' },
      };
    });
    const inProgressTasks = [
      { id: 101, title: 'Alpha việc', status: 'IN_PROGRESS', due_date: '2026-06-20', assignee_id: 6, assignee: { id: 6, full_name: 'Bình Demo' } },
      { id: 102, title: 'Charlie việc', status: 'IN_PROGRESS', due_date: '2026-06-05', assignee_id: 6, assignee: { id: 6, full_name: 'Bình Demo' } },
      { id: 103, title: 'Bravo việc', status: 'IN_PROGRESS', due_date: '2026-06-12', assignee_id: 6, assignee: { id: 6, full_name: 'Bình Demo' } },
    ];

    const projectsById = {
      '30': {
        id: 30,
        title: 'Dự án Demo 30',
        milestones: [],
        members: [],
        tasks: [...todoTasks, ...inProgressTasks],
      },
      '40': {
        id: 40,
        title: 'Dự án Demo 40',
        milestones: [],
        members: [],
        tasks: [
          { id: 201, title: 'Việc dự án 40', status: 'TODO', due_date: '2026-07-01', assignee_id: null, assignee: null },
        ],
      },
    };

    const routeId = { v: '30' };
    const { Page, getSearch } = await loadProjectDetailPage({
      routeId,
      initialSearch: 'view=list&sort=title:desc',
      projectsById,
    });
    const root = createRoot(dom.window.document.getElementById('root')!);
    const doc = dom.window.document;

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

    await act(async () => { root.render(h(Page)); });

    // Initial ungrouped list keeps sort=title:desc from URL
    assert.equal(doc.querySelector('button[data-sort-col="title"]')?.getAttribute('data-sort-order'), 'descend');
    assert.equal(new URLSearchParams(getSearch()).get('sort'), 'title:desc');

    // Switch groupBy to status -> sort=title:desc is preserved across all groups
    const groupSelect = doc.querySelector('select[aria-label="Nhóm theo"]') as HTMLSelectElement;
    await setSelect(groupSelect, 'status');
    assert.equal(new URLSearchParams(getSearch()).get('sort'), 'title:desc');

    const todoGroup = () => doc.querySelector('[data-task-group="TODO"]')!;
    const inProgressGroup = () => doc.querySelector('[data-task-group="IN_PROGRESS"]')!;

    assert.equal(todoGroup().querySelector('button[data-sort-col="title"]')?.getAttribute('data-sort-order'), 'descend');
    assert.equal(inProgressGroup().querySelector('button[data-sort-col="title"]')?.getAttribute('data-sort-order'), 'descend');
    assert.deepEqual(
      [...inProgressGroup().querySelectorAll('tr[data-task-id]')].map((r) => r.getAttribute('data-task-id')),
      ['102', '103', '101'],
    );

    // TODO group has 12 tasks -> paginated (10 on page 1), IN_PROGRESS has 3 tasks -> pagination hidden
    const todoPagination = todoGroup().querySelector('[data-pagination="true"]');
    assert.ok(todoPagination, 'TODO group (>10 tasks) must render pagination');
    assert.equal(todoPagination?.getAttribute('data-total'), '12');
    assert.equal(todoPagination?.getAttribute('data-page-size'), '10');
    assert.equal(todoPagination?.getAttribute('data-current'), '1');
    assert.equal(todoGroup().querySelectorAll('tr[data-task-id]').length, 10);
    assert.deepEqual(
      [...todoGroup().querySelectorAll('tr[data-task-id]')].slice(0, 2).map((r) => r.getAttribute('data-task-id')),
      ['12', '11'],
    );
    assert.equal(inProgressGroup().querySelector('[data-pagination="true"]'), null);

    // Go to page 2 of TODO group -> shows remaining 2 tasks (id 2, 1) without losing sort
    const page2Btn = todoGroup().querySelector('button[data-page="2"]') as HTMLButtonElement;
    await act(async () => { page2Btn.click(); });
    assert.equal(todoGroup().querySelector('[data-pagination="true"]')?.getAttribute('data-current'), '2');
    assert.deepEqual(
      [...todoGroup().querySelectorAll('tr[data-task-id]')].map((r) => r.getAttribute('data-task-id')),
      ['2', '1'],
    );
    assert.equal(new URLSearchParams(getSearch()).get('sort'), 'title:desc');

    // Changing filter resets group pagination back to page 1
    const searchInput = doc.querySelector('input[aria-label="Tìm công việc"]') as HTMLInputElement;
    await setInput(searchInput, 'Task');
    assert.equal(todoGroup().querySelector('[data-pagination="true"]')?.getAttribute('data-current'), '1');
    await setInput(searchInput, '');
    await act(async () => { (todoGroup().querySelector('button[data-page="2"]') as HTMLButtonElement).click(); });
    assert.equal(todoGroup().querySelector('[data-pagination="true"]')?.getAttribute('data-current'), '2');

    // Click sort on due column in IN_PROGRESS group -> ALL groups update to due:asc and reset to page 1
    const inProgressDueSort = inProgressGroup().querySelector('button[data-sort-col="due"]') as HTMLButtonElement;
    await act(async () => { inProgressDueSort.click(); });
    assert.equal(new URLSearchParams(getSearch()).get('sort'), 'due:asc');
    assert.equal(todoGroup().querySelector('button[data-sort-col="due"]')?.getAttribute('data-sort-order'), 'ascend');
    assert.equal(inProgressGroup().querySelector('button[data-sort-col="due"]')?.getAttribute('data-sort-order'), 'ascend');
    assert.equal(todoGroup().querySelector('button[data-sort-col="title"]')?.getAttribute('data-sort-order'), '');
    assert.equal(todoGroup().querySelector('[data-pagination="true"]')?.getAttribute('data-current'), '1');
    assert.deepEqual(
      [...inProgressGroup().querySelectorAll('tr[data-task-id]')].map((r) => r.getAttribute('data-task-id')),
      ['102', '103', '101'],
    );
    // Task 12 has earliest due_date (2026-06-13) and Task 3 has 2026-06-22 on page 1
    assert.equal(todoGroup().querySelectorAll('tr[data-task-id]')[0].getAttribute('data-task-id'), '12');

    // Switch groupBy to assignee -> sort due:asc stays, and pagination resets to page 1
    await setSelect(groupSelect, 'assignee');
    const assigneeGroup5 = doc.querySelector('[data-task-group="5"]')!;
    assert.equal(new URLSearchParams(getSearch()).get('sort'), 'due:asc');
    assert.equal(assigneeGroup5.querySelector('button[data-sort-col="due"]')?.getAttribute('data-sort-order'), 'ascend');
    assert.equal(assigneeGroup5.querySelector('[data-pagination="true"]')?.getAttribute('data-current'), '1');

    // Switch groupBy back to none -> sort due:asc still preserved
    await setSelect(groupSelect, 'none');
    assert.equal(new URLSearchParams(getSearch()).get('sort'), 'due:asc');
    assert.equal(doc.querySelector('button[data-sort-col="due"]')?.getAttribute('data-sort-order'), 'ascend');

    // Switch project -> sort key is cleared from URL and table sortOrder resets
    routeId.v = '40';
    await act(async () => { root.render(h(Page)); });
    assert.equal(new URLSearchParams(getSearch()).toString(), '');
    assert.equal(doc.querySelector('button[data-sort-col="due"]')?.getAttribute('data-sort-order'), '');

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

test('ProjectDetailPage: responsive columns (< md vs >= md), wrapping action cell, and unified COMPLETED progress', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const g = globalThis as any;
  const prev = { window: g.window, document: g.document, localStorage: g.localStorage, act: g.IS_REACT_ACT_ENVIRONMENT };
  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  dom.window.localStorage.setItem('user', JSON.stringify({ id: 5 }));

  try {
    const projectsById = {
      '50': {
        id: 50,
        title: 'Dự án Đã Hoàn Thành',
        status: 'COMPLETED',
        milestones: [],
        members: [],
        tasks: [
          { id: 1, title: 'Việc 1', status: 'DONE', creator_id: 5 },
          { id: 2, title: 'Việc 2', status: 'TODO', creator_id: 5 },
        ],
      },
    };

    const mobileLoaded = await loadProjectDetailPage({
      routeId: { v: '50' },
      projectsById,
      breakpoints: { xs: true, sm: false, md: false },
    });
    const root = createRoot(dom.window.document.getElementById('root')!);
    await act(async () => { root.render(h(mobileLoaded.Page)); });

    const doc = dom.window.document;
    const mobileTitleTh = doc.querySelector('th[data-col-key="title"]');
    assert.equal(mobileTitleTh?.getAttribute('data-fixed'), '');
    assert.equal(mobileTitleTh?.getAttribute('data-width'), '160');

    const actionTh = doc.querySelector('th[data-col-key="timer"]');
    assert.equal(actionTh?.getAttribute('data-width'), '150');

    const editBtn = doc.querySelector('button[aria-label="Sửa công việc"]');
    const actionWrap = editBtn?.parentElement?.parentElement as HTMLElement | null;
    assert.ok(actionWrap);
    assert.equal(actionWrap!.style.flexWrap, 'wrap');
    assert.equal(actionWrap!.style.gap, '4px');

    const progressBar = doc.querySelector('[data-progress]');
    assert.equal(progressBar?.getAttribute('data-progress'), '100');
    assert.match(doc.body.textContent || '', /100%/);
    assert.match(doc.body.textContent || '', /1\/2 công việc hoàn thành/);

    await act(async () => { root.unmount(); });

    const desktopLoaded = await loadProjectDetailPage({
      routeId: { v: '50' },
      projectsById,
      breakpoints: { md: true },
    });
    const root2 = createRoot(dom.window.document.getElementById('root')!);
    await act(async () => { root2.render(h(desktopLoaded.Page)); });
    const desktopTitleTh = doc.querySelector('th[data-col-key="title"]');
    assert.equal(desktopTitleTh?.getAttribute('data-fixed'), 'left');
    assert.equal(desktopTitleTh?.getAttribute('data-width'), '220');

    await act(async () => { root2.unmount(); });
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
