import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { JSDOM } from 'jsdom';
import dayjs from 'dayjs';
import duration from 'dayjs/plugin/duration.js';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import * as labels from '../../utils/projectLabels.ts';
import * as taskFilters from '../../utils/projectTaskFilters.ts';
import * as projectProgress from '../../utils/projectProgress.ts';
import * as brand from '../../theme/brand.ts';

const { createElement: h } = React;

async function loadTaskTimer(api: any) {
  const source = await readFile(new URL('../TaskTimer.tsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });

  const Button = ({ children, onClick }: any) => h('button', { type: 'button', onClick }, children);
  const Input: any = () => null;
  Input.TextArea = ({ value, onChange }: any) =>
    h('textarea', { value: value ?? '', onChange: (e: any) => onChange?.({ target: { value: e.target.value } }) });
  const Modal = ({ open, onOk, onCancel, children }: any) =>
    open
      ? h(
          'div',
          { 'data-modal': 'true' },
          children,
          h('button', { type: 'button', 'data-ok': 'true', onClick: onOk }, 'Lưu'),
          h('button', { type: 'button', onClick: onCancel }, 'Huỷ'),
        )
      : null;

  const antd = {
    Button,
    Modal,
    Input,
    message: { success() {}, error() {} },
  };
  const icons = new Proxy({}, { get: () => () => null });
  const modules: Record<string, unknown> = {
    react: React,
    antd,
    '@ant-design/icons': icons,
    dayjs,
    'dayjs/plugin/duration': duration,
    '../utils/api': { default: api, __esModule: true },
    '../utils/projectLabels': labels,
  };
  const compiled: any = { exports: {} };
  new Function('module', 'exports', 'require', code)(compiled, compiled.exports, (id: string) => {
    if (!(id in modules)) throw new Error(`Unexpected module import in test: ${id}`);
    return modules[id];
  });
  return compiled.exports.default as React.ComponentType<any>;
}

test('TaskTimer skips /tasks/:id/logs when runningLoaded/runningSince props are supplied and keeps legacy fallback otherwise', async (t) => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const g = globalThis as any;
  const prev = { window: g.window, document: g.document, localStorage: g.localStorage, act: g.IS_REACT_ACT_ENVIRONMENT };
  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  dom.window.localStorage.setItem('user', JSON.stringify({ id: 7 }));

  try {
    const getUrls: string[] = [];
    const postCalls: Array<{ url: string; body: any }> = [];
    const api = {
      get: async (url: string) => {
        getUrls.push(url);
        if (url === '/tasks/my-running-timer') {
          return {
            data: { id: 1, task_id: 202, start_time: new Date(Date.now() - 5000).toISOString() },
          };
        }
        return { data: null };
      },
      post: async (url: string, body: any) => {
        postCalls.push({ url, body });
        return { data: {} };
      },
    };
    const TaskTimer = await loadTaskTimer(api);
    const root = createRoot(dom.window.document.getElementById('root')!);

    await t.test('controlled mode (runningLoaded=false then runningLoaded=true) never calls /tasks/:id/logs and fires onUpdate on start/stop', async () => {
      let updateCount = 0;
      const onUpdate = () => { updateCount++; };
      await act(async () => {
        root.render(h(TaskTimer, { taskId: 101, runningSince: null, runningLoaded: false, onUpdate }));
      });
      assert.equal(getUrls.length, 0);
      assert.doesNotMatch(dom.window.document.body.textContent || '', /Bắt đầu làm/);

      await act(async () => {
        root.render(h(TaskTimer, { taskId: 101, runningSince: new Date(Date.now() - 10000).toISOString(), runningLoaded: true, onUpdate }));
      });
      assert.equal(getUrls.length, 0);
      assert.match(dom.window.document.body.textContent || '', /Dừng/);

      const stopBtn = [...dom.window.document.querySelectorAll('button')].find((b) => (b.textContent || '').includes('Dừng'));
      assert.ok(stopBtn);
      await act(async () => {
        stopBtn!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });
      const okBtn = dom.window.document.querySelector('[data-ok="true"]');
      assert.ok(okBtn);
      await act(async () => {
        okBtn!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });
      assert.equal(postCalls[0]?.url, '/tasks/101/stop-timer');
      assert.equal(updateCount, 1);

      await act(async () => {
        root.render(h(TaskTimer, { taskId: 101, runningSince: null, runningLoaded: true, onUpdate }));
      });
      const startBtn = [...dom.window.document.querySelectorAll('button')].find((b) => (b.textContent || '').includes('Bắt đầu làm'));
      assert.ok(startBtn);
      await act(async () => {
        startBtn!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });
      assert.equal(postCalls[1]?.url, '/tasks/101/start-timer');
      assert.equal(updateCount, 2);
      assert.equal(getUrls.length, 0);
    });

    await t.test('uncontrolled mode without runningSince/runningLoaded calls GET /tasks/my-running-timer once even across multiple TaskTimers', async () => {
      await act(async () => {
        root.render(
          h(
            'div',
            null,
            h(TaskTimer, { taskId: 202 }),
            h(TaskTimer, { taskId: 203 }),
            h(TaskTimer, { taskId: 204 }),
          ),
        );
      });
      assert.deepEqual(getUrls, ['/tasks/my-running-timer']);
      assert.match(dom.window.document.body.textContent || '', /Dừng/);
      assert.match(dom.window.document.body.textContent || '', /Bắt đầu làm/);
    });

    await t.test('ProjectDetailPage loads /tasks/timers/running once and passes runningSince/runningLoaded/onUpdate to TaskTimer', async () => {
      const source = await readFile(new URL('../../pages/ProjectDetailPage.tsx', import.meta.url), 'utf8');
      const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });
      const timerProps: any[] = [];
      const pageGetUrls: string[] = [];
      const Box = ({ children }: any) => h('div', null, children);
      const Form: any = ({ children }: any) => h('form', null, children);
      Form.Item = Box;
      Form.useForm = () => [{ setFieldsValue() {}, resetFields() {}, submit() {} }];
      const Tabs = ({ items }: any) => h('div', null, items.map((i: any) => h('section', { key: i.key }, i.children)));
      const Table = ({ dataSource = [], columns = [] }: any) =>
        h(
          'div',
          null,
          dataSource.map((row: any) =>
            h(
              'div',
              { key: row.id },
              columns.map((c: any, idx: number) => {
                const val = c.dataIndex ? row[c.dataIndex] : row;
                return h('span', { key: c.key || c.dataIndex || idx }, c.render ? (c.dataIndex ? c.render(val, row) : c.render(row)) : val);
              }),
            ),
          ),
        );
      const Input: any = () => null;
      Input.TextArea = () => null;
      const Select: any = () => null;
      Select.Option = () => null;
      const Descriptions: any = ({ children, extra }: any) => h('div', null, extra, children);
      Descriptions.Item = Box;
      const Avatar: any = Box;
      Avatar.Group = Box;
      const pageApi = {
        get: async (url: string) => {
          pageGetUrls.push(url);
          if (url === '/projects/99') {
            return {
              data: {
                id: 99,
                title: 'Demo Project',
                milestones: [],
                members: [],
                tasks: [
                  { id: 10, title: 'Task 10', status: 'IN_PROGRESS' },
                  { id: 11, title: 'Task 11', status: 'TODO' },
                ],
              },
            };
          }
          if (url === '/tasks/timers/running') {
            return { data: [{ task_id: 10, start_time: '2026-12-26T05:00:00.000Z' }] };
          }
          return { data: url.includes('cost-summary') ? null : [] };
        },
        put: async () => ({ data: {} }),
        post: async () => ({ data: {} }),
        delete: async () => ({ data: {} }),
      };
      const pageModules: Record<string, unknown> = {
        react: React,
        antd: {
          Card: Box, Table, Button: Box, Tag: Box, Tabs, Descriptions, Modal: () => null, Drawer: () => null, Form, Input,
          DatePicker: () => null, message: { success() {}, error() {} }, Row: Box, Col: Box,
          Progress: () => null, Select, Typography: { Title: Box, Text: Box }, Space: Box,
          Avatar, Tooltip: Box, Popconfirm: Box, Segmented: () => null, Grid: { useBreakpoint: () => ({ md: true }) },
        },
        '@ant-design/icons': new Proxy({}, { get: () => () => null }),
        dayjs,
        'react-router-dom': {
          useParams: () => ({ id: '99' }),
          useNavigate: () => () => {},
          useSearchParams: () => [new URLSearchParams(), () => {}],
        },
        '../utils/projectLabels': labels,
        '../utils/optionSearch': await import('../../utils/optionSearch.ts'),
        '../utils/projectTaskFilters': taskFilters,
        '../utils/projectProgress': projectProgress,
        '../theme/brand': brand,
        '../utils/api': { default: pageApi, __esModule: true },
        '../components/TaskTimer': {
          default: (props: any) => {
            timerProps.push(props);
            return null;
          },
          __esModule: true,
        },
        '../components/ProjectGantt': { default: () => null, __esModule: true },
        '../components/tasks/TaskKanbanBoard': { default: () => null, __esModule: true },
        '../hooks/useMobile': { default: () => false, __esModule: true },
        '../hooks/usePermission': { default: () => ({ canCreate: true, canUpdate: true, canDelete: true, canView: true }), __esModule: true },
      };
      const compiledPage: any = { exports: {} };
      new Function('module', 'exports', 'require', code)(compiledPage, compiledPage.exports, (id: string) => {
        if (!(id in pageModules)) throw new Error(`Unexpected module import in test: ${id}`);
        return pageModules[id];
      });
      const ProjectDetailPage = compiledPage.exports.default as React.ComponentType;
      await act(async () => { root.render(h(ProjectDetailPage)); });

      assert.equal(pageGetUrls.filter((u) => u === '/tasks/timers/running').length, 1);
      assert.equal(pageGetUrls.filter((u) => u.includes('/logs')).length, 0);
      const t10Matches = timerProps.filter((p) => p.taskId === 10);
      const t11Matches = timerProps.filter((p) => p.taskId === 11);
      const t10 = t10Matches[t10Matches.length - 1];
      const t11 = t11Matches[t11Matches.length - 1];
      assert.equal(t10?.runningSince, '2026-12-26T05:00:00.000Z');
      assert.equal(t10?.runningLoaded, true);
      assert.equal(typeof t10?.onUpdate, 'function');
      assert.equal(t11?.runningSince, null);
      assert.equal(t11?.runningLoaded, true);
    });

    await t.test('unmount before POST /start-timer resolves creates no interval and skips onUpdate', async () => {
      let releasePost: () => void = () => {};
      const postGate = new Promise<void>((r) => { releasePost = r; });
      let updateCalled = 0;
      let intervalCreated = 0;
      const origSetInterval = globalThis.setInterval;
      const origClearInterval = globalThis.clearInterval;
      const activeIds = new Set<any>();
      globalThis.setInterval = ((fn: any, ms?: number, ...args: any[]) => {
        intervalCreated++;
        const id = origSetInterval(fn, ms, ...args);
        activeIds.add(id);
        return id;
      }) as typeof setInterval;
      globalThis.clearInterval = ((id: any) => {
        activeIds.delete(id);
        return origClearInterval(id);
      }) as typeof clearInterval;

      try {
        const delayedApi = {
          get: async () => ({ data: [] }),
          post: async () => { await postGate; return { data: {} }; },
        };
        const DelayedTaskTimer = await loadTaskTimer(delayedApi);
        const container = dom.window.document.createElement('div');
        dom.window.document.body.appendChild(container);
        const tempRoot = createRoot(container);
        await act(async () => {
          tempRoot.render(h(DelayedTaskTimer, {
            taskId: 301,
            runningSince: null,
            runningLoaded: true,
            onUpdate: () => { updateCalled++; },
          }));
        });
        const startBtn = [...container.querySelectorAll('button')].find((b) => (b.textContent || '').includes('Bắt đầu làm'));
        assert.ok(startBtn);
        await act(async () => {
          startBtn!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        });
        await act(async () => {
          tempRoot.unmount();
        });
        const intervalsBeforeResolve = intervalCreated;
        releasePost();
        await act(async () => {
          await postGate;
        });
        assert.equal(intervalCreated, intervalsBeforeResolve);
        assert.equal(activeIds.size, 0);
        assert.equal(updateCalled, 0);
        container.remove();
      } finally {
        for (const id of activeIds) origClearInterval(id);
        globalThis.setInterval = origSetInterval;
        globalThis.clearInterval = origClearInterval;
      }
    });

    await t.test('taskId change before GET /logs resolves ignores stale response and creates no interval', async () => {
      let releaseFirstLogs: () => void = () => {};
      const firstLogsGate = new Promise<void>((r) => { releaseFirstLogs = r; });
      let intervalCreated = 0;
      const origSetInterval = globalThis.setInterval;
      const origClearInterval = globalThis.clearInterval;
      const activeIds = new Set<any>();
      globalThis.setInterval = ((fn: any, ms?: number, ...args: any[]) => {
        intervalCreated++;
        const id = origSetInterval(fn, ms, ...args);
        activeIds.add(id);
        return id;
      }) as typeof setInterval;
      globalThis.clearInterval = ((id: any) => {
        activeIds.delete(id);
        return origClearInterval(id);
      }) as typeof clearInterval;

      try {
        const switchApi = {
          get: async (url: string) => {
            if (url === '/tasks/my-running-timer') {
              await firstLogsGate;
              return { data: { id: 1, task_id: 401, start_time: new Date().toISOString() } };
            }
            return { data: null };
          },
          post: async () => ({ data: {} }),
        };
        const SwitchTaskTimer = await loadTaskTimer(switchApi);
        const container = dom.window.document.createElement('div');
        dom.window.document.body.appendChild(container);
        const tempRoot = createRoot(container);
        await act(async () => {
          tempRoot.render(h(SwitchTaskTimer, { taskId: 401 }));
        });
        await act(async () => {
          tempRoot.render(h(SwitchTaskTimer, { taskId: 402 }));
        });
        releaseFirstLogs();
        await act(async () => {
          await firstLogsGate;
        });
        assert.equal(intervalCreated, 0);
        assert.doesNotMatch(container.textContent || '', /Dừng/);
        assert.match(container.textContent || '', /Bắt đầu làm/);
        await act(async () => { tempRoot.unmount(); });
        container.remove();
      } finally {
        for (const id of activeIds) origClearInterval(id);
        globalThis.setInterval = origSetInterval;
        globalThis.clearInterval = origClearInterval;
      }
    });

    await t.test('ProjectDetailPage keeps runningLoaded=false (no Start button) when /tasks/timers/running rejects and preserves known timers on reload error', async () => {
      const source = await readFile(new URL('../../pages/ProjectDetailPage.tsx', import.meta.url), 'utf8');
      const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });
      const timerProps: any[] = [];
      let failTimers = true;
      let timerAttempt = 0;
      const Box = ({ children }: any) => h('div', null, children);
      const Button = ({ children, onClick }: any) => h('button', { type: 'button', onClick }, children);
      const Form: any = ({ children }: any) => h('form', null, children);
      Form.Item = Box;
      Form.useForm = () => [{ setFieldsValue() {}, resetFields() {}, submit() {} }];
      const Tabs = ({ items }: any) => h('div', null, items.map((i: any) => h('section', { key: i.key }, i.children)));
      const Table = ({ dataSource = [], columns = [] }: any) =>
        h(
          'div',
          null,
          dataSource.map((row: any) =>
            h(
              'div',
              { key: row.id },
              columns.map((c: any, idx: number) => {
                const val = c.dataIndex ? row[c.dataIndex] : row;
                return h('span', { key: c.key || c.dataIndex || idx }, c.render ? (c.dataIndex ? c.render(val, row) : c.render(row)) : val);
              }),
            ),
          ),
        );
      const Input: any = () => null;
      Input.TextArea = () => null;
      const Select: any = () => null;
      Select.Option = () => null;
      const Descriptions: any = ({ children, extra }: any) => h('div', null, extra, children);
      Descriptions.Item = Box;
      const Avatar: any = Box;
      Avatar.Group = Box;
      const pageApi = {
        get: async (url: string) => {
          if (url === '/projects/99') {
            return {
              data: {
                id: 99,
                title: 'Demo Project',
                milestones: [],
                members: [],
                tasks: [{ id: 10, title: 'Task 10', status: 'IN_PROGRESS' }],
              },
            };
          }
          if (url === '/tasks/timers/running') {
            timerAttempt++;
            if (failTimers) throw new Error('Network error');
            return { data: [{ task_id: 10, start_time: '2026-12-26T05:00:00.000Z' }] };
          }
          return { data: url.includes('cost-summary') ? null : [] };
        },
        put: async () => ({ data: {} }),
        post: async () => ({ data: {} }),
        delete: async () => ({ data: {} }),
      };
      const pageModules: Record<string, unknown> = {
        react: React,
        antd: {
          Card: Box, Table, Button, Tag: Box, Tabs, Descriptions, Modal: () => null, Drawer: () => null, Form, Input,
          DatePicker: () => null, message: { success() {}, error() {} }, Row: Box, Col: Box,
          Progress: () => null, Select, Typography: { Title: Box, Text: Box }, Space: Box,
          Avatar, Tooltip: Box, Popconfirm: Box, Segmented: () => null, Grid: { useBreakpoint: () => ({ md: true }) },
        },
        '@ant-design/icons': new Proxy({}, { get: () => () => null }),
        dayjs,
        'react-router-dom': {
          useParams: () => ({ id: '99' }),
          useNavigate: () => () => {},
          useSearchParams: () => [new URLSearchParams(), () => {}],
        },
        '../utils/projectLabels': labels,
        '../utils/optionSearch': await import('../../utils/optionSearch.ts'),
        '../utils/projectTaskFilters': taskFilters,
        '../utils/projectProgress': projectProgress,
        '../theme/brand': brand,
        '../utils/api': { default: pageApi, __esModule: true },
        '../components/TaskTimer': {
          default: (props: any) => {
            timerProps.push(props);
            return h(TaskTimer, props);
          },
          __esModule: true,
        },
        '../components/ProjectGantt': { default: () => null, __esModule: true },
        '../components/tasks/TaskKanbanBoard': { default: () => null, __esModule: true },
        '../hooks/useMobile': { default: () => false, __esModule: true },
        '../hooks/usePermission': { default: () => ({ canCreate: true, canUpdate: true, canDelete: true, canView: true }), __esModule: true },
      };
      const compiledPage: any = { exports: {} };
      new Function('module', 'exports', 'require', code)(compiledPage, compiledPage.exports, (id: string) => {
        if (!(id in pageModules)) throw new Error(`Unexpected module import in test: ${id}`);
        return pageModules[id];
      });
      const ProjectDetailPage = compiledPage.exports.default as React.ComponentType;
      await act(async () => { root.render(h(ProjectDetailPage)); });

      const firstProp = timerProps[timerProps.length - 1];
      assert.equal(firstProp?.runningLoaded, false);
      assert.equal(firstProp?.runningSince, null);
      assert.doesNotMatch(dom.window.document.body.textContent || '', /Bắt đầu làm/);

      // Retry succeeds and loads running timer
      failTimers = false;
      const retryBtn = [...dom.window.document.querySelectorAll('button')].find((b) => (b.textContent || '').includes('Thử lại'));
      assert.ok(retryBtn);
      await act(async () => {
        retryBtn!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });
      const loadedProp = timerProps[timerProps.length - 1];
      assert.equal(loadedProp?.runningLoaded, true);
      assert.equal(loadedProp?.runningSince, '2026-12-26T05:00:00.000Z');
      assert.match(dom.window.document.body.textContent || '', /Dừng/);

      // Subsequent reload fails: preserved map of same project is kept (not wiped to empty)
      failTimers = true;
      await act(async () => {
        await loadedProp.onUpdate();
      });
      const afterReloadErrProp = timerProps[timerProps.length - 1];
      assert.equal(afterReloadErrProp?.runningLoaded, true);
      assert.equal(afterReloadErrProp?.runningSince, '2026-12-26T05:00:00.000Z');
      assert.match(dom.window.document.body.textContent || '', /Dừng/);
      assert.ok(timerAttempt >= 3);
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
