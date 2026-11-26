import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readContext, resetSession } from '../src/index';
import { makeHarness, rec } from './helper';

test('用例11：切换会话不得串用上一会话的状态；重置后不留旧数据', async () => {
  const h = makeHarness();
  const a = h.session('hospital');
  const b = h.session('hospital');

  await h.agent.signToText({ sessionId: a, recognition: rec(a, [['内科', 0.9]]) });

  const ctxA = readContext(h.db, a, 'hospital');
  const ctxB = readContext(h.db, b, 'hospital');

  assert.equal(ctxA.entities.department, '内科');
  assert.equal(ctxB.entities.department, undefined, '新会话不得继承旧会话实体');

  const cleared = resetSession(h.db, a);
  assert.ok(cleared.conversations >= 1);

  const afterReset = readContext(h.db, a, 'hospital');
  assert.deepEqual(afterReset.entities, {});
  assert.equal(afterReset.topic, null);
  assert.equal(afterReset.intent, null);
});
