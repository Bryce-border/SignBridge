import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHarness, rec } from './helper';

test('用例13：问候场景，单个词也要给出完整句子', async () => {
  const h = makeHarness();
  const sid = h.session('greeting');

  const res = await h.agent.signToText({
    sessionId: sid,
    recognition: rec(sid, [['你好', 0.9]]),
  });

  assert.equal(res.status, 'success');
  assert.equal(res.translation, '你好。');
  assert.ok(res.evidence.some((e) => e.id.startsWith('greet_')), '应命中问候场景知识');
});

test('用例14：我爱你三个词按原序拆成三个动作', async () => {
  const h = makeHarness();
  const sid = h.session('greeting');

  const res = await h.agent.textToSign({ sessionId: sid, text: '我爱你' });

  assert.equal(res.signPlan.status, 'complete');
  assert.deepEqual(
    res.signPlan.actions.map((a) => a.concept),
    ['我', '爱', '你'],
  );
  assert.equal(res.signPlan.verified, false, '素材是占位卡，必须如实标为未核验');
});

test('用例15：问候场景不认识的手势要明确拒识，而不是硬给一个词', async () => {
  const h = makeHarness();
  const sid = h.session('greeting');

  const res = await h.agent.signToText({
    sessionId: sid,
    recognition: rec(sid, [['火星', 0.9]]),
  });

  assert.equal(res.status, 'unsupported');
  assert.equal(res.translation, null);
});
