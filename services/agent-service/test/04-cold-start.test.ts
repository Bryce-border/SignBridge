import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHarness, rec } from './helper';

test('用例04：没有历史上下文时也不能崩，且不应硬给确定译文', async () => {
  const h = makeHarness();
  const sid = h.session('campus');

  const res = await h.agent.signToText({
    sessionId: sid,
    recognition: rec(sid, [['在哪里', 0.7]]),
  });

  assert.equal(res.status, 'needs_confirmation');
  assert.equal(res.needsConfirmation, true);
  assert.ok(!res.contextUsed.includes('recent_turns'), '冷启动不应声称使用了历史对话');
});
