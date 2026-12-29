import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { JSDOM } from 'jsdom';
import dayjs from 'dayjs';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import * as labels from '../../utils/projectLabels.ts';
import * as projectGantt from '../../utils/projectGantt.ts';

const { createElement: h } = React;

async function loadProjectGantt(opts?: { putImpl?: (url: string, body: any) => Promise<any>; canUpdate?: boolean }) {
  const source = await readFile(new URL('../ProjectGantt.tsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });

  const calls = {
    put: [] as Array<{ url: string; body: any }>,
    warning: [] as string[],
    error: [] as string[],
    success: [] as string[],
  };
  let latestOnDateChange: ((task: any) => Promise<boolean> | boolean) | null = null;
  let latestGanttTasks: any[] = [];

  const antd = {
    Tag: ({ children }: any) => h('span', null, children),
    message: {
      warning: (m: string) => calls.warning.push(m),
      error: (m: string) => calls.error.push(m),
      success: (m: string) => calls.success.push(m),
    },
  };

  const modules: Record<string, unknown> = {
    react: React,
    antd,
    dayjs,
    'gantt-task-react': {
      Gantt: ({ tasks, onDateChange }: any) => {
        latestGanttTasks = tasks;
        latestOnDateChange = onDateChange;
        return h('div', { 'data-gantt': 'true' });
      },
      ViewMode: { Day: 'Day' },
    },
    'gantt-task-react/dist/index.css': {},
    '../utils/api': {
      default: {
        put: async (url: string, body: any) => {
          calls.put.push({ url, body });
          return opts?.putImpl ? opts.putImpl(url, body) : { data: {} };
        },
      },
      __esModule: true,
    },
    '../hooks/usePermission': {
      default: () => ({ canUpdate: opts?.canUpdate ?? true }),
      __esModule: true,
    },
    '../utils/projectLabels': labels,
    '../utils/projectGantt': projectGantt,
  };

  const compiled: any = { exports: {} };
  new Function('module', 'exports', 'require', code)(compiled, compiled.exports, (id: string) => {
    if (!(id in modules)) throw new Error(`Unexpected module import in test: ${id}`);
    return modules[id];
  });

  return {
    ProjectGantt: compiled.exports.default as React.ComponentType<any>,
    calls,
    getGanttTasks: () => latestGanttTasks,
    triggerDateChange: (task: any) => latestOnDateChange?.(task),
  };
}

test('ProjectGantt sends version when changing task dates and handles 409 conflict', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const g = globalThis as any;
  const prev = { window: g.window, document: g.document, localStorage: g.localStorage, act: g.IS_REACT_ACT_ENVIRONMENT };
  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  dom.window.localStorage.setItem('user', JSON.stringify({ id: 5 }));

  try {
    let failConflict = false;
    const { ProjectGantt, calls, getGanttTasks, triggerDateChange } = await loadProjectGantt({
      putImpl: async () => {
        if (failConflict) {
          const err: any = new Error('Conflict');
          err.response = { status: 409, data: { message: labels.TASK_VERSION_CONFLICT_MESSAGE } };
          throw err;
        }
        return { data: { version: 5 } };
      },
    });

    const root = createRoot(dom.window.document.getElementById('root')!);
    let updateCount = 0;
    const tasks = [
      {
        id: 11,
        title: 'Việc Gantt',
        status: 'TODO',
        creator_id: 5,
        start_date: '2026-01-01T00:00:00.000Z',
        due_date: '2026-01-03T00:00:00.000Z',
        version: 4,
      },
    ];
    const milestones = [
      {
        id: 10,
        title: 'Mốc Gantt',
        status: 'ACTIVE',
        start_date: '2026-01-01T00:00:00.000Z',
        due_date: '2026-01-05T00:00:00.000Z',
      },
    ];

    await act(async () => {
      root.render(h(ProjectGantt, { tasks, milestones, onUpdate: () => { updateCount += 1; } }));
    });

    const ganttTask = getGanttTasks().find((t) => t.id === 't-11');
    const ganttMilestone = getGanttTasks().find((t) => t.id === 'm-10');
    assert.ok(ganttTask);
    assert.ok(ganttMilestone);

    const newStart = new Date('2026-01-02T00:00:00.000Z');
    const newEnd = new Date('2026-01-04T00:00:00.000Z');

    const okResult = await act(async () => {
      const first = triggerDateChange({ ...ganttTask, start: newStart, end: newEnd });
      const duplicate = triggerDateChange({ ...ganttTask, start: newStart, end: newEnd });
      assert.equal(await duplicate, false);
      assert.equal(calls.put.length, 1);
      return await first;
    });
    assert.equal(okResult, true);
    assert.deepEqual(calls.put[0], {
      url: '/tasks/11',
      body: { start_date: newStart, due_date: newEnd, version: 4 },
    });
    assert.equal(updateCount, 1);

    await act(async () => {
      await triggerDateChange({ ...ganttMilestone, start: newStart, end: newEnd });
    });
    assert.deepEqual(calls.put[1], {
      url: '/projects/milestones/10',
      body: { start_date: newStart, due_date: newEnd },
    });
    assert.equal(updateCount, 2);

    failConflict = true;
    const conflictResult = await act(async () =>
      triggerDateChange({ ...ganttTask, start: newStart, end: newEnd }),
    );
    assert.equal(calls.put[2].body.version, 5, 'reuse PUT version while props still have version 4');
    assert.equal(conflictResult, false);
    assert.equal(calls.warning[0], labels.TASK_VERSION_CONFLICT_MESSAGE);
    assert.equal(calls.error.length, 0);
    assert.equal(updateCount, 3);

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
