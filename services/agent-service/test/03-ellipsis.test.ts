import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHarness, rec } from './helper';

test('用例03：连续对话省略主语时，应从上下文补全实体', async () => {
  const h = makeHarness();
  const sid = h.session('hospital');

  const first = await h.agent.signToText({
    sessionId: sid,
    recognition: rec(sid, [['内科', 0.9]]),
  });
  assert.equal(first.status, 'success');

  const second = await h.agent.signToText({
    sessionId: sid,
    recognition: rec(sid, [['挂号', 0.9]]),
  });

  assert.equal(second.status, 'success');
  assert.ok(second.translation?.includes('内科'), `译文应补全科室，实际为：${second.translation}`);
  assert.ok(second.contextUsed.includes('recent_turns'), 'contextUsed 应包含近期对话');
});
