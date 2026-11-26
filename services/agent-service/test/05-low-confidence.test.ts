import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHarness, rec } from './helper';

test('用例05：置信度低于阈值时进入确认分支', async () => {
  const h = makeHarness();
  const sid = h.session('hospital');

  const res = await h.agent.signToText({
    sessionId: sid,
    recognition: rec(sid, [['药', 0.41]], { status: 'uncertain' }),
  });

  assert.equal(res.needsConfirmation, true);
  assert.equal(res.translation, null);
  assert.ok(res.candidates.length >= 1);
});
