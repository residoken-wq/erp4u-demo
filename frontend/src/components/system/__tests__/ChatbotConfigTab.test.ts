import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

type CapturedFormItem = {
  name?: unknown;
  label?: unknown;
  extra?: unknown;
  childProps?: Record<string, unknown>;
};

async function loadChatbotConfigTabModule(options?: {
  initialConfig?: Record<string, unknown>;
  onPut?: (url: string, payload: unknown) => void;
  formValuesToSubmit?: Record<string, unknown>;
}) {
  const source = await readFile(new URL('../ChatbotConfigTab.tsx', import.meta.url), 'utf8');
  const { code } = await transform(source, { loader: 'tsx', format: 'cjs' });

  const { createElement } = React;
  const formItems: CapturedFormItem[] = [];
  let onFinishHandler: ((values: unknown) => Promise<void> | void) | null = null;
  let storedValues: Record<string, unknown> = {};

  const Box = ({ children }: React.PropsWithChildren) => createElement('div', null, children);
  const FormMock = Object.assign(
    ({ children, onFinish }: React.PropsWithChildren<{ onFinish?: (v: unknown) => void }>) => {
      onFinishHandler = onFinish ?? null;
      return createElement('form', null, children);
    },
    {
      Item: ({
        name,
        label,
        extra,
        children,
      }: React.PropsWithChildren<{ name?: unknown; label?: unknown; extra?: unknown }>) => {
        const childEl = React.isValidElement(children) ? children : null;
        formItems.push({
          name,
          label,
          extra,
          childProps: childEl ? (childEl.props as Record<string, unknown>) : undefined,
        });
        return createElement(
          'div',
          { 'data-form-item': JSON.stringify(name) },
          typeof label === 'string' ? createElement('label', null, label) : null,
          children,
          typeof extra === 'string' ? createElement('div', { 'data-extra': 'true' }, extra) : null,
        );
      },
      useForm: () => [
        {
          setFieldsValue: (vals: Record<string, unknown>) => {
            storedValues = { ...storedValues, ...vals };
          },
          setFieldValue: (name: string, val: unknown) => {
            storedValues[name] = val;
          },
          getFieldValue: (name: string) => storedValues[name],
          getFieldsValue: () => options?.formValuesToSubmit ?? storedValues,
          submit: () => onFinishHandler?.(options?.formValuesToSubmit ?? storedValues),
        },
      ],
      useWatch: () => undefined,
    },
  );

  const CollapseMock = ({
    items,
  }: {
    items?: Array<{ key: string; label: React.ReactNode; children: React.ReactNode }>;
  }) =>
    createElement(
      'div',
      null,
      ...(items ?? []).map((item) =>
        createElement('div', { key: item.key }, item.label, item.children),
      ),
    );

  const SelectMock = Object.assign(Box, { Option: Box });
  const IconStub = () => createElement('span');

  const antd = {
    Badge: Box,
    Form: FormMock,
    Input: Object.assign(Box, { TextArea: Box }),
    InputNumber: (props: Record<string, unknown>) =>
      createElement('input', {
        type: 'number',
        min: props.min,
        max: props.max,
      }),
    Button: Box,
    Switch: Box,
    message: {
      loading: () => () => {},
      success: () => {},
      error: () => {},
      info: () => {},
    },
    Spin: Box,
    Row: Box,
    Col: Box,
    Card: Box,
    Alert: Box,
    Popconfirm: Box,
    Select: SelectMock,
    Collapse: CollapseMock,
    Tag: Box,
    Typography: { Title: Box, Text: Box, Paragraph: Box },
    Checkbox: Box,
    TimePicker: Box,
    Upload: Box,
    Divider: ({ children }: React.PropsWithChildren) =>
      createElement('div', { 'data-divider': 'true' }, children),
  };

  const icons = new Proxy(
    {},
    {
      get: () => IconStub,
    },
  );

  const initialConfig = options?.initialConfig ?? {
    retention_days: { chat: 90, attachment: 180, request: 365 },
  };

  const apiMock = {
    get: async (url: string) => {
      if (url === '/chatbot/admin/config') return { data: initialConfig };
      if (url === '/chatbot/admin/status') return { data: null };
      if (url === '/lookups/users') return { data: [] };
      return { data: {} };
    },
    put: async (url: string, payload: unknown) => {
      options?.onPut?.(url, payload);
      return { data: payload };
    },
    post: async () => ({ data: {} }),
  };

  const modules: Record<string, unknown> = {
    react: React,
    antd,
    '@ant-design/icons': icons,
    dayjs: Object.assign(() => ({}), {}),
    '../../utils/api': apiMock,
    '../../utils/uploadLimits': { IMAGE_UPLOAD_MAX_BYTES: 1024 * 1024, IMAGE_UPLOAD_MAX_MB: 1 },
    '../../config': { API_URL: 'http://localhost:3999/api' },
  };

  const compiled = {
    exports: {} as {
      ChatbotConfigTab?: React.ComponentType;
      deepMerge?: (base: unknown, over: unknown) => unknown;
    },
  };
  new Function('module', 'exports', 'require', code)(compiled, compiled.exports, (id: string) => {
    if (!(id in modules)) {
      throw new Error(`Unexpected module import in test: ${id}`);
    }
    return modules[id];
  });

  return {
    ChatbotConfigTab: compiled.exports.ChatbotConfigTab!,
    deepMerge: compiled.exports.deepMerge!,
    formItems,
    triggerSubmit: async () => {
      await onFinishHandler?.(options?.formValuesToSubmit ?? storedValues);
    },
  };
}

test('ChatbotConfigTab retention_days UI & deepMerge preservation', async (t) => {
  await t.test('deepMerge preserves retention_days.attachment and request when only chat is updated', async () => {
    const { deepMerge } = await loadChatbotConfigTabModule();
    const base = {
      display_name: 'Trợ lý AI',
      retention_days: { chat: 90, attachment: 180, request: 365 },
    };
    const over = {
      retention_days: { chat: 120 },
    };
    assert.deepEqual(deepMerge(base, over), {
      display_name: 'Trợ lý AI',
      retention_days: { chat: 120, attachment: 180, request: 365 },
    });

    const overWithUndefined = {
      retention_days: { chat: 60, attachment: undefined, request: undefined },
    };
    assert.deepEqual(deepMerge(base, overWithUndefined), {
      display_name: 'Trợ lý AI',
      retention_days: { chat: 60, attachment: 180, request: 365 },
    });
  });

  await t.test('renders "Lưu trữ dữ liệu" with chat 30..365, hides attachment & request, and preserves them on save', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    globalThis.window = dom.window as unknown as Window & typeof globalThis;
    globalThis.document = dom.window.document;

    let savedUrl = '';
    let savedPayload: unknown = null;

    const { ChatbotConfigTab, formItems, triggerSubmit } = await loadChatbotConfigTabModule({
      initialConfig: {
        display_name: 'Trợ lý AI Demo',
        retention_days: { chat: 90, attachment: 180, request: 365 },
      },
      formValuesToSubmit: {
        retention_days: { chat: 120 },
      },
      onPut: (url, payload) => {
        savedUrl = url;
        savedPayload = payload;
      },
    });

    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(React.createElement(ChatbotConfigTab));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });

      const html = container.innerHTML;
      assert.ok(html.includes('Lưu trữ dữ liệu'), 'Expected "Lưu trữ dữ liệu" heading');
      assert.ok(
        !html.includes('Lưu Trữ Dữ Liệu (Retention Days)'),
        'Old heading should not be rendered',
      );

      const chatItem = formItems.find(
        (item) => Array.isArray(item.name) && item.name[0] === 'retention_days' && item.name[1] === 'chat',
      );
      assert.ok(chatItem, 'retention_days.chat Form.Item should be rendered');
      assert.equal(chatItem.childProps?.min, 30);
      assert.equal(chatItem.childProps?.max, 365);
      assert.equal(
        chatItem.extra,
        'Từ 30 đến 365 ngày. Tin nhắn cũ hơn sẽ bị xoá, không khôi phục được.',
      );

      const attachmentItem = formItems.find(
        (item) =>
          Array.isArray(item.name) && item.name[0] === 'retention_days' && item.name[1] === 'attachment',
      );
      const requestItem = formItems.find(
        (item) =>
          Array.isArray(item.name) && item.name[0] === 'retention_days' && item.name[1] === 'request',
      );
      assert.equal(attachmentItem, undefined, 'retention_days.attachment should be hidden');
      assert.equal(requestItem, undefined, 'retention_days.request should be hidden');

      await act(async () => {
        await triggerSubmit();
      });
      assert.equal(savedUrl, '/chatbot/admin/config');
      assert.deepEqual((savedPayload as { retention_days?: unknown }).retention_days, {
        chat: 120,
        attachment: 180,
        request: 365,
      });
    } finally {
      await act(async () => {
        root.unmount();
      });
      dom.window.close();
      globalThis.window = prevWindow;
      globalThis.document = prevDocument;
    }
  });
});

test('ChatbotConfigTab hidden limits fields & deepMerge preservation', async (t) => {
  await t.test('deepMerge preserves hidden limits fields when updating active limits', async () => {
    const { deepMerge } = await loadChatbotConfigTabModule();
    const base = {
      display_name: 'Trợ lý AI',
      limits: {
        session_per_ip_hour: 20,
        msg_per_session_5m: 30,
        msg_per_ip_5m: 60,
        submit_per_session_hour: 5,
        upload_per_session_hour: 12,
        llm_concurrency: 6,
        unassigned_alert_min: 45,
        max_message_chars: 1000,
      },
    };

    const overOmitted = {
      limits: {
        session_per_ip_hour: 25,
      },
    };
    assert.deepEqual(deepMerge(base, overOmitted), {
      display_name: 'Trợ lý AI',
      limits: {
        session_per_ip_hour: 25,
        msg_per_session_5m: 30,
        msg_per_ip_5m: 60,
        submit_per_session_hour: 5,
        upload_per_session_hour: 12,
        llm_concurrency: 6,
        unassigned_alert_min: 45,
        max_message_chars: 1000,
      },
    });

    const overUndefined = {
      limits: {
        msg_per_session_5m: 40,
        upload_per_session_hour: undefined,
        llm_concurrency: undefined,
        unassigned_alert_min: undefined,
      },
    };
    assert.deepEqual(deepMerge(base, overUndefined), {
      display_name: 'Trợ lý AI',
      limits: {
        session_per_ip_hour: 20,
        msg_per_session_5m: 40,
        msg_per_ip_5m: 60,
        submit_per_session_hour: 5,
        upload_per_session_hour: 12,
        llm_concurrency: 6,
        unassigned_alert_min: 45,
        max_message_chars: 1000,
      },
    });
  });

  await t.test('hides unassigned_alert_min, upload_per_session_hour, and llm_concurrency and preserves them on save', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    globalThis.window = dom.window as unknown as Window & typeof globalThis;
    globalThis.document = dom.window.document;

    let savedUrl = '';
    let savedPayload: unknown = null;

    const { ChatbotConfigTab, formItems, triggerSubmit } = await loadChatbotConfigTabModule({
      initialConfig: {
        display_name: 'Trợ lý AI Demo',
        limits: {
          session_per_ip_hour: 20,
          msg_per_session_5m: 30,
          msg_per_ip_5m: 60,
          submit_per_session_hour: 5,
          upload_per_session_hour: 15,
          llm_concurrency: 4,
          unassigned_alert_min: 45,
          max_message_chars: 1000,
        },
        retention_days: { chat: 90, attachment: 180, request: 365 },
      },
      formValuesToSubmit: {
        display_name: 'Trợ lý AI Demo Mới',
        limits: {
          session_per_ip_hour: 35,
          msg_per_session_5m: 30,
          msg_per_ip_5m: 60,
          submit_per_session_hour: 8,
        },
      },
      onPut: (url, payload) => {
        savedUrl = url;
        savedPayload = payload;
      },
    });

    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(React.createElement(ChatbotConfigTab));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });

      const html = container.innerHTML;
      assert.ok(!html.includes('Thời gian cảnh báo yêu cầu chưa xử lý'), 'unassigned_alert_min label should be hidden');
      assert.ok(!html.includes('Tải file / giờ'), 'upload_per_session_hour label should be hidden');
      assert.ok(!html.includes('LLM đồng thời'), 'llm_concurrency label should be hidden');

      for (const hiddenKey of ['unassigned_alert_min', 'upload_per_session_hour', 'llm_concurrency']) {
        const item = formItems.find(
          (entry) => Array.isArray(entry.name) && entry.name[0] === 'limits' && entry.name[1] === hiddenKey,
        );
        assert.equal(item, undefined, `limits.${hiddenKey} Form.Item should not be rendered`);
      }

      for (const activeKey of ['session_per_ip_hour', 'msg_per_session_5m', 'msg_per_ip_5m', 'submit_per_session_hour']) {
        const item = formItems.find(
          (entry) => Array.isArray(entry.name) && entry.name[0] === 'limits' && entry.name[1] === activeKey,
        );
        assert.ok(item, `limits.${activeKey} Form.Item should remain rendered`);
      }

      await act(async () => {
        await triggerSubmit();
      });

      assert.equal(savedUrl, '/chatbot/admin/config');
      const saved = savedPayload as { display_name?: string; limits?: Record<string, unknown> };
      assert.equal(saved.display_name, 'Trợ lý AI Demo Mới');
      assert.deepEqual(saved.limits, {
        session_per_ip_hour: 35,
        msg_per_session_5m: 30,
        msg_per_ip_5m: 60,
        submit_per_session_hour: 8,
        upload_per_session_hour: 15,
        llm_concurrency: 4,
        unassigned_alert_min: 45,
        max_message_chars: 1000,
      });
    } finally {
      await act(async () => {
        root.unmount();
      });
      dom.window.close();
      globalThis.window = prevWindow;
      globalThis.document = prevDocument;
    }
  });
});
