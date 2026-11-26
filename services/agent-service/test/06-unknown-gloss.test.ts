import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHarness, rec } from './helper';

test('用例06：未知 Gloss 不得产生译文', async () => {
  const h = makeHarness();
  const sid = h.session('hospital');

  const res = await h.agent.signToText({
    sessionId: sid,
    recognition: rec(sid, [['火星', 0.95]]),
  });

  assert.equal(res.status, 'unsupported');
  assert.equal(res.translation, null);
  assert.equal(res.errorCode, 'UNKNOWN_GLOSS');
  assert.equal(res.candidates.length, 0);
});
