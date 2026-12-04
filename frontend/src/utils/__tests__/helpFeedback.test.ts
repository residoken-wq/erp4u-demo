import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canSubmitFeedback,
  submitHelpFeedback,
  type FeedbackSessionMap,
} from '../helpFeedback.ts';

test('canSubmitFeedback returns true for unsubmitted article, false for submitted or invalid article', () => {
  const map: FeedbackSessionMap = {
    'COR-001': 'up',
  };

  assert.equal(canSubmitFeedback(map, 'COR-002'), true);
  assert.equal(canSubmitFeedback(map, 'COR-001'), false);
  assert.equal(canSubmitFeedback(map, ''), false);
  assert.equal(canSubmitFeedback(map, null as any), false);
});

test('submitHelpFeedback calls api once and updates session state', async () => {
  const calls: { url: string; data: any }[] = [];
  const mockApi = {
    post: async (url: string, data: any) => {
      calls.push({ url, data });
      return { data: { success: true } };
    },
  };

  let sessionMap: FeedbackSessionMap = {};

  const res1 = await submitHelpFeedback(mockApi, 'COR-001', 'up', sessionMap);
  assert.equal(res1.success, true);
  assert.equal(res1.alreadySubmitted, undefined);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    url: '/help/feedback',
    data: { articleId: 'COR-001', kind: 'up' },
  });
  sessionMap = res1.nextMap;
  assert.deepEqual(sessionMap, { 'COR-001': 'up' });

  // Second attempt on the same article: blocked by session state, API NOT called again
  const res2 = await submitHelpFeedback(mockApi, 'COR-001', 'down', sessionMap);
  assert.equal(res2.success, false);
  assert.equal(res2.alreadySubmitted, true);
  assert.equal(calls.length, 1); // No new API call
  assert.deepEqual(res2.nextMap, { 'COR-001': 'up' });

  // Different article: allowed
  const res3 = await submitHelpFeedback(mockApi, 'SAL-005', 'down', sessionMap);
  assert.equal(res3.success, true);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], {
    url: '/help/feedback',
    data: { articleId: 'SAL-005', kind: 'down' },
  });
  assert.deepEqual(res3.nextMap, { 'COR-001': 'up', 'SAL-005': 'down' });
});

test('submitHelpFeedback handles network error gracefully without throwing', async () => {
  const mockApi = {
    post: async () => {
      throw new Error('Network error');
    },
  };

  const sessionMap: FeedbackSessionMap = {};
  const res = await submitHelpFeedback(mockApi, 'COR-003', 'up', sessionMap);

  assert.equal(res.success, false);
  assert.equal(res.error?.message, 'Network error');
  // State should not be marked as submitted on error so user can retry later if desired
  assert.deepEqual(res.nextMap, {});
});
