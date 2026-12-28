import test from 'node:test';
import assert from 'node:assert/strict';
import { pendingRequest } from '../pendingRequest.ts';

test('share only concurrent reads in the same session', async () => {
  let calls = 0;
  let session: string | null = 'one';
  const load = pendingRequest(async () => ++calls, () => session);
  const first = load();
  assert.equal(load(), first);
  session = 'two';
  const next = load();
  assert.notEqual(next, first);
  assert.equal(await next, 2);
  assert.equal(await load(), 3);
  session = null;
  assert.notEqual(load(), load());
});

test('refresh after a write supersedes a pending read and survives its cleanup', async () => {
  const finish: Array<() => void> = [];
  const load = pendingRequest(() => new Promise<void>(resolve => finish.push(resolve)), () => 'one');
  const old = load();
  const fresh = load(true);
  assert.notEqual(old, fresh);
  finish[0]();
  await old;
  assert.equal(load(), fresh);
  finish[1]();
  await fresh;
});

test('a failed read can be retried', async () => {
  let calls = 0;
  const load = pendingRequest(async () => {
    if (++calls === 1) throw new Error('offline');
    return calls;
  }, () => 'one');
  await assert.rejects(load(), /offline/);
  assert.equal(await load(), 2);
});
