import assert from 'node:assert/strict';
import test from 'node:test';
import { buildHelpContentDocument } from '../export-help-content.ts';
import type { HelpTopic, KnowledgeVideoItem } from '../../src/data/help/types.ts';

function sampleTopic(overrides: Partial<HelpTopic> = {}): HelpTopic {
  return {
    id: 'SAL-001',
    title: 'Lập đơn bán hàng',
    category: 'SALES',
    categoryName: 'Bán hàng & CRM',
    tags: ['Đơn hàng'],
    summary: 'Hướng dẫn lập đơn bán hàng mẫu.',
    estimatedReadTime: '4 phút',
    updatedAt: '23/12/2026',
    steps: [{ title: 'Bước 1', description: 'Chọn khách hàng mẫu.' }],
    ...overrides,
  };
}

function sampleVideo(overrides: Partial<KnowledgeVideoItem> = {}): KnowledgeVideoItem {
  return {
    id: 'video-sales-demo',
    title: 'Video tạo đơn',
    category: 'SALES',
    categoryName: 'Bán hàng & CRM',
    description: 'Hướng dẫn thao tác.',
    duration: '04:00',
    level: 'Cơ bản',
    keySteps: ['Mở màn hình đơn bán'],
    topicId: 'SAL-001',
    ...overrides,
  };
}

test('buildHelpContentDocument strips contentRenderer and exports valid JSON document', () => {
  const withRenderer = sampleTopic({
    contentRenderer: () => 'ignored-at-export',
  });
  const result = buildHelpContentDocument([withRenderer], [sampleVideo()], '0.0.1+abc123');
  assert.deepEqual(result.errors, []);
  assert.ok(result.document);
  assert.equal(result.document.schemaVersion, 1);
  assert.equal(result.document.generatedFrom, '0.0.1+abc123');
  assert.equal(result.document.articles.length, 1);
  assert.equal('contentRenderer' in result.document.articles[0], false);
  assert.equal(result.document.videos.length, 1);
});

test('buildHelpContentDocument fails on functions and non-string ReactNode descriptions', () => {
  const withReactNode = sampleTopic({
    steps: [
      {
        title: 'Bảng quyền',
        description: { $$typeof: Symbol.for('react.element'), type: 'div', props: {} } as any,
      },
    ],
  });
  const reactResult = buildHelpContentDocument([withReactNode], [], '0.0.1');
  assert.ok(reactResult.errors.length > 0);
  assert.ok(reactResult.errors.some((e) => e.includes('SAL-001.steps[0].description')));

  const withFn = sampleTopic({
    extraHandler: (() => 'fn') as any,
  } as any);
  const fnResult = buildHelpContentDocument([withFn], [], '0.0.1');
  assert.ok(fnResult.errors.length > 0);
  assert.ok(fnResult.errors.some((e) => e.includes('SAL-001.extraHandler')));
});
