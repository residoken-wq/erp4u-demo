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

async function load(opts: { routeId: { v: string }; api: any; forms: any[] }) {
  const source = await readFile(new URL('../ProjectDetailPage.tsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });
  const useForm = () => {
    const [f] = React.useState(() => {
      const o: any = { setFieldsValue() {}, resetFields() {}, submit() {} };
      opts.forms.push(o);
      return o;
    });
    return [f];
  };
  const Form: any = ({ form, onFinish, children }: any) => {
    form.__onFinish = onFinish;
    return h('form', null, children);
  };
  Form.Item = Box;
  Form.useForm = useForm;
  const Modal = ({ open, title, children }: any) => (open ? h('div', { 'data-modal': String(title) }, children) : null);
  const Button = ({ children, onClick }: any) => h('button', { onClick }, children);
  const Tabs = ({ items }: any) => h('div', null, items.map((i: any) => h('section', { id: i.key }, i.children)));
  const Input: any = () => null;
  Input.TextArea = () => null;
  const Select: any = () => null;
  Select.Option = () => null;
  const Descriptions: any = ({ children, extra }: any) => h('div', null, extra, children);
  Descriptions.Item = Box;
  const Avatar: any = Box;
  Avatar.Group = Box;
  const Segmented = ({ options, onChange }: any) =>
    h(
      'div',
      { 'data-segmented': 'true' },
      options.map((opt: any) =>
        h('button', { key: opt.value, type: 'button', 'data-mode': opt.value, onClick: () => onChange?.(opt.value) }, opt.label),
      ),
    );
  const antd = {
    Card: Box, Table: () => null, Button, Tag: Box, Tabs, Descriptions, Modal, Drawer: Modal, Form, Input, DatePicker: () => null,
    message: { success() {}, error() {} }, Row: Box, Col: Box, Progress: () => null, Select,
    Typography: { Title: Box, Text: Box }, Space: Box, Avatar, Tooltip: Box, Popconfirm: Box, Segmented,
    Grid: { useBreakpoint: () => ({ md: true }) },
  };
  const icons = new Proxy({}, { get: () => () => null });
  const modules: Record<string, unknown> = {
    react: React, antd, '@ant-design/icons': icons, dayjs,
    'react-router-dom': {
      useParams: () => ({ id: opts.routeId.v }),
      useNavigate: () => () => {},
      useSearchParams: () => {
        const [sp, setSp] = React.useState(() => new URLSearchParams());
        return [
          sp,
          (next: any) => {
            const resolved = typeof next === 'function' ? next(sp) : next;
            setSp(new URLSearchParams(resolved));
          },
        ];
      },
    },
    '../utils/projectLabels': labels,
    '../utils/optionSearch': await import('../../utils/optionSearch.ts'),
    '../utils/projectTaskFilters': taskFilters,
    '../utils/projectProgress': projectProgress,
    '../theme/brand': brand,
    '../utils/api': { default: opts.api, __esModule: true },
    '../components/TaskTimer': { default: () => null, __esModule: true },
    '../components/ProjectGantt': { default: () => null, __esModule: true },
    '../components/tasks/TaskKanbanBoard': { default: () => h('div', { 'data-kanban': 'true' }), __esModule: true },
    '../hooks/useMobile': { default: () => false, __esModule: true },
    '../hooks/usePermission': { default: () => ({ canCreate: true, canUpdate: true, canDelete: true }), __esModule: true },
  };
  const compiled: any = { exports: {} };
  new Function('module', 'exports', 'require', code)(compiled, compiled.exports, (id: string) => {
    if (!(id in modules)) throw new Error(`Unexpected module import in test: ${id}`);
    return modules[id];
  });
  return compiled.exports.default as React.ComponentType;
}

test('ProjectDetailPage: switching project resets modals and ignores late callbacks of the old project', async (t) => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const g = globalThis as any;
  const prev = { window: g.window, document: g.document, localStorage: g.localStorage, act: g.IS_REACT_ACT_ENVIRONMENT };
  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  try {
    const routeId = { v: 'A' };
    const forms: any[] = [];
    let releasePut: () => void = () => {};
    const putGate = new Promise<void>((r) => { releasePut = r; });
    const getCalls: string[] = [];
    const api = {
      get: async (url: string) => {
        getCalls.push(url);
        const m = url.match(/^\/projects\/(\w+)(\/cost-summary)?$/);
        if (m && !m[2]) return { data: { id: m[1], title: `Project ${m[1]}`, milestones: [], tasks: [], members: [] } };
        return { data: url.includes('cost-summary') ? null : [] };
      },
      put: async () => { await putGate; return { data: {} }; },
      post: async () => ({ data: {} }),
      delete: async () => ({ data: {} }),
    };
    const Page = await load({ routeId, api, forms });
    const root = createRoot(dom.window.document.getElementById('root')!);
    const render = () => act(async () => { root.render(h(Page)); });
    const text = () => dom.window.document.body.textContent || '';
    const modals = () => dom.window.document.querySelectorAll('[data-modal]').length;
    const clickButton = async (label: string) => {
      const b = [...dom.window.document.querySelectorAll('button')].find((x) => (x.textContent || '').includes(label));
      assert.ok(b, `button ${label}`);
      await act(async () => { b!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); });
    };

    await render();
    assert.match(text(), /Project A/);

    await t.test('open modal on A, switch to B: modals closed', async () => {
      await clickButton('Thêm công việc');
      assert.equal(modals(), 1);
      routeId.v = 'B';
      await render();
      assert.match(text(), /Project B/);
      assert.equal(modals(), 0);
    });

    await t.test('late PUT of A does not overwrite B, close B modal or refetch A', async () => {
      routeId.v = 'A';
      await render();
      assert.match(text(), /Project A/);
      await clickButton('Quản lý thành viên');
      assert.equal(modals(), 1);
      const membersForm = forms[2];
      let saving: Promise<void> = Promise.resolve();
      await act(async () => { saving = membersForm.__onFinish({ member_ids: [1] }); });
      routeId.v = 'B';
      await render();
      assert.match(text(), /Project B/);
      await clickButton('Thêm công việc');
      assert.equal(modals(), 1);
      const before = getCalls.length;
      releasePut();
      await act(async () => { await saving; });
      assert.match(text(), /Project B/);
      assert.doesNotMatch(text(), /Project A/);
      assert.equal(modals(), 1, 'B task modal must stay open');
      assert.equal(getCalls.slice(before).filter((u) => u === '/projects/A').length, 0);
    });

    await t.test('project task view mode uses project_tasks_view_mode without touching tasks_view_mode', async () => {
      dom.window.localStorage.setItem('tasks_view_mode', 'list');
      dom.window.localStorage.setItem('project_tasks_view_mode', 'kanban');
      await act(async () => { root.render(h(Page, { key: 'initial' })); });
      assert.ok(dom.window.document.querySelector('[data-kanban="true"]'));
      await clickButton('Danh sách');
      assert.equal(dom.window.document.querySelector('[data-kanban="true"]'), null);
      assert.equal(dom.window.localStorage.getItem('project_tasks_view_mode'), 'list');
      const kanbanBtn = dom.window.document.querySelector('button[data-mode="kanban"]') as HTMLButtonElement;
      assert.ok(kanbanBtn, 'kanban mode button');
      await act(async () => { kanbanBtn.click(); });
      assert.equal(dom.window.localStorage.getItem('project_tasks_view_mode'), 'kanban');
      assert.equal(dom.window.localStorage.getItem('tasks_view_mode'), 'list');
      await act(async () => { root.render(h(Page, { key: 'reopened' })); });
      assert.ok(dom.window.document.querySelector('[data-kanban="true"]'));
    });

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
