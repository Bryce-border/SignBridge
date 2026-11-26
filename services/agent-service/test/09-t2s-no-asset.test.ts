import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHarness } from './helper';

test('用例09：没有对应素材时必须明说，不得播放替代动作', async () => {
  const h = makeHarness();
  const sid = h.session('campus');

  const res = await h.agent.textToSign({ sessionId: sid, text: '我想去图书馆借书' });

  assert.notEqual(res.signPlan.status, 'complete');
  assert.ok(res.signPlan.unsupportedConcepts.includes('借书'), '缺失概念应被列出');
  assert.equal(
    res.signPlan.actions.some((a) => a.concept === '借书'),
    false,
    '没有素材的概念不得出现在播放计划里',
  );
  assert.ok(res.signPlan.actions.every((a) => Boolean(a.signAssetId)), '播放项必须都有素材');
});
