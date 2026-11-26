import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHarness } from './helper';

test('用例08：有素材时，SignPlan 应完整且每个动作都指向素材库里的条目', async () => {
  const h = makeHarness();
  const sid = h.session('hospital');

  const res = await h.agent.textToSign({ sessionId: sid, text: '我想去医院挂号' });

  assert.equal(res.signPlan.status, 'complete');
  // 词表里有「我」「去」之后，这句话会拆成 4 个概念，这才更接近手语的 gloss 序列
  assert.deepEqual(
    res.signPlan.actions.map((a) => a.concept),
    ['我', '去', '医院', '挂号'],
  );
  for (const action of res.signPlan.actions) {
    assert.ok(action.signAssetId, '每个动作都应有素材 id');
    assert.ok(h.data.assets.some((a) => a.id === action.signAssetId), '素材 id 必须真实存在');
    assert.equal(action.verified, false, '当前素材是占位素材，必须如实标为未核验');
  }
  assert.equal(res.signPlan.unsupportedConcepts.length, 0);
});
