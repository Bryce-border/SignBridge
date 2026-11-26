import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHarness, rec } from './helper';
import { createMockProvider } from '../src/index';

test('普通话输入按日常词库顺序匹配本地动作图', async () => {
  const h = makeHarness();
  const sessionId = h.session('general');

  const result = await h.agent.textToSign({ sessionId, text: '我要喝水' });

  assert.deepEqual(result.dictionaryActions?.map((action) => action.gloss), ['我', '要', '喝水']);
  assert.equal(result.dictionaryUnmatched?.length, 0);
  assert.equal(result.degradation.llm, 'not_used');
  assert.equal(result.signPlan.status, 'complete');
  assert.equal(result.dictionaryActions?.[0]?.imagePath, 'images/wo.jpg');
  assert.equal(result.dictionaryActions?.[1]?.imagePath, 'images/xiangyao-2.jpg');
  assert.equal(result.dictionaryActions?.[2]?.composedFrom?.length, 2);
  assert.match(result.dictionaryActions?.[1]?.normalizationNote ?? '', /“想要”/);
});

test('语言整理若改变人称，保留完整词序，包括日常词库独有的词', async () => {
  const mock = createMockProvider();
  const h = makeHarness({ llm: {
    info: mock.info,
    async reason(input) {
      const result = await mock.reason(input);
      return { ...result, reply: '你想要喝水。', candidates: [{ meaning: '你想要喝水。', evidenceIds: [] }] };
    },
  } });
  const sessionId = h.session('general');
  const result = await h.agent.signToText({ sessionId, recognition: rec(sessionId,
    [['我', 0.94], ['想要', 0.94], ['喝水', 0.94]], { source: 'qwen_multimodal', recognitionMode: 'continuous' }) });
  assert.equal(result.translation, '我想要喝水');
  assert.equal(result.degradation.llm, 'invalid_output');
});
