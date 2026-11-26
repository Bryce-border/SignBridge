import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLlmClient } from '../src/index';
import type { ReasoningRequest } from '../src/types';

function request(): ReasoningRequest {
  return {
    task: 'sign2text',
    scene: 'hospital',
    glosses: [{ gloss: '医院', confidence: 0.9 }],
    context: {
      sessionId: 's_x',
      scene: 'hospital',
      topic: null,
      intent: null,
      entities: {},
      updatedAt: new Date().toISOString(),
    },
    recent: [],
    knowledge: [],
    glossDict: [{ gloss: '医院', meaning: '医疗机构', scenes: ['hospital'] }],
    assetVocabulary: [{ concept: '医院', assetId: 'PH_HOSPITAL', verified: false }],
  };
}

test('用例07：模型不可用时，必须显式降级到离线规则而不是报错', async () => {
  const llm = createLlmClient({
    provider: 'openai',
    baseUrl: 'http://127.0.0.1:9/v1',
    apiKey: 'sk-test',
    model: 'test-model',
    timeoutMs: 600,
    temperature: 0,
  });

  const result = await llm.reason(request());

  assert.notEqual(result.degradation.llm, 'ok', '降级状态必须被标记');
  assert.ok(result.candidates.length > 0, '降级后仍应给出可演示的结果');
  assert.ok(result.reply, '降级后仍应有译文');
});
