import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHarness, rec } from './helper';

test('用例01：医院场景下的歧义 Gloss 必须要求确认', async () => {
  const h = makeHarness();
  const sid = h.session('hospital');

  const res = await h.agent.signToText({
    sessionId: sid,
    recognition: rec(sid, [['在哪里', 0.83]]),
  });

  assert.equal(res.needsConfirmation, true);
  assert.equal(res.status, 'needs_confirmation');
  assert.equal(res.translation, null);
  assert.ok((res.candidates?.length ?? 0) >= 2, '应给出至少两个候选解释');
  assert.ok(res.confirmationQuestion?.includes('还是'), '确认问题应包含两个候选');
});
