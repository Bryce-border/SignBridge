import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSession, loadData } from '@signbridge/agent-service';
import { signRecognitionRequestSchema } from '@signbridge/shared';
import Fastify from 'fastify';
import { makeHarness } from '../../agent-service/test/helper';
import { createQwenGestureRecognizer } from '../src/clients/qwenGesture';
import { buildGesturePrompt } from '../src/clients/gesturePrompt';
import { registerTranslationRoutes } from '../src/routes/translation';
import { loadConfig } from '../src/config';
import { buildServer } from '../src/server';

const flash = 'qwen3.8-omni-flash';
const realtime = 'qwen3.8-omni-flash-realtime';
const frames = ['AA==', 'AQ==', 'Ag=='].map(data => 'data:image/jpeg;base64,' + data);
const dictionary = loadData(process.cwd()).signDictionary;
const go = { hand: '拇小指', motion: '由内向外移动', ending: '单动作结束' };
const point = { hand: '食指', motion: '指向对方', ending: '单动作结束' };

test('固定使用 Flash 并核对三种易混词，报告的画面线索须与词条一致', async () => {
  const config = { apiKey: 'test', baseUrl: 'https://example.invalid/v1', timeoutMs: 1000 };
  let sequence: Array<{gloss: string; confidence: number; cues?: unknown}> = [];
  let requestModel: string | undefined;
  const recognize = createQwenGestureRecognizer(config, async (_url, init) => {
    requestModel = JSON.parse(String(init?.body)).model;
    return Response.json({ model: 'qwen-flash-snapshot', choices: [{ message: { content: JSON.stringify({ sequence }) } }] });
  });

  sequence = [
    { gloss: '去', confidence: .91, cues: go },
    { gloss: '您', confidence: .89, cues: { ...point, hand: '平掌' } },
    { gloss: '你好', confidence: .9, cues: { ...point, ending: '接好' } },
  ];
  const good = await recognize(frames, dictionary, 'vision_final');
  assert.equal(requestModel, flash);
  assert.equal(good.requestedModelId, flash);
  assert.equal(good.modelId, 'qwen-flash-snapshot');
  assert.deepEqual(good.recognizedSequence.map(word => word.gloss), ['去', '你', '你好']);

  sequence = [
    { gloss: '你', confidence: .99, cues: go },
    { gloss: '你好', confidence: .99, cues: point },
    { gloss: '去', confidence: .99 },
    { gloss: '你', confidence: .99, cues: { ...point, ending: '接半圈' } },
  ];
  const unclear = await recognize(frames, dictionary, 'vision_preview');
  assert.equal(unclear.status, 'uncertain');
  assert.deepEqual(unclear.recognizedSequence, []);
  assert.match(unclear.notice ?? '', /后续动作/);
  const prompt = buildGesturePrompt(dictionary, true);
  assert.match(prompt, /预览/);
  assert.match(prompt, /本库按顺序拼合：你→好/);
});

test('视觉请求接受固定模型或省略名称，其他名称在调用前拒绝', async t => {
  const { db, data, agent } = makeHarness();
  const id = createSession(db, 'general', 'model-selection');
  const app = Fastify();
  t.after(async () => { await app.close(); db.close(); });
  let calls = 0;
  await registerTranslationRoutes(app, { db, data, agent, config: loadConfig(), startedAt: Date.now(), llm: { provider: 'mock', model: 'local', configured: false } },
    async () => {
      calls++;
      return { status: 'uncertain', modelId: flash, recognizedSequence: [], unmatchedGlosses: [] };
    });
  const base = { sessionId: id, frames, stage: 'vision_preview' };
  for (const modelId of [flash, undefined]) {
    const response = await app.inject({ method: 'POST', url: '/api/translation/recognize-sign', payload: { ...base, modelId } });
    assert.equal(response.statusCode, 200, response.body);
  }
  assert.equal(calls, 2);
  for (const modelId of [realtime, 'qwen-mt-uni', 'unknown-model']) {
    assert.equal(signRecognitionRequestSchema.safeParse({ ...base, modelId }).success, false);
  }
});

test('区分单独的好和完整问候，问候中的指向、半圈与拇指必须来自同段有序帧', async () => {
  let sequence: unknown[] = [];
  const recognize = createQwenGestureRecognizer({ apiKey: 'test', baseUrl: 'https://example.invalid', timeoutMs: 1000 },
    async () => Response.json({ choices: [{ message: { content: JSON.stringify({ sequence }) } }] }));
  const thumb = { startClear: true, thumb: 3 };
  const pluralGreeting = { ...thumb, point: 1, arc: 2 };
  for (const [gloss, evidence, expected] of [
    ['好', thumb, '好'], ['好', { ...thumb, point: 1 }, '你好'],
    ['好', pluralGreeting, '你们好'], ['你们好', pluralGreeting, '你们好'],
    ['你们好', thumb, null], ['好', { ...pluralGreeting, startClear: false }, null],
    ['你们好', { ...pluralGreeting, arc: 1 }, null], ['好', { ...thumb, thumb: 4 }, null],
  ] as const) {
    sequence = [{ gloss, confidence: 0.96, greetingFrames: evidence }];
    const result = await recognize(frames, dictionary, 'vision_final');
    assert.deepEqual(result.recognizedSequence.map(word => word.gloss), expected ? [expected] : []);
    assert.equal(result.status, expected ? 'success' : 'uncertain');
    if (expected === '你们好') {
      assert.deepEqual(result.recognizedSequence[0].dictionaryAction.composedFrom?.map(part => part.gloss), ['你们', '好']);
      assert.equal(result.recognizedSequence[0].dictionaryAction.signerVerified, false);
    }
  }
  sequence = [{ gloss: '好', confidence: 1, greetingFrames: thumb }];
  assert.equal((await recognize(frames, dictionary, 'vision_final', true)).recognizedSequence.length, 0);
  sequence = [{ gloss: '你们', confidence: .9 }, { gloss: '好', confidence: .9, greetingFrames: thumb }];
  assert.deepEqual((await recognize(frames, dictionary)).recognizedSequence.map(w => w.gloss), ['你们', '好']);
});

test('最终识别参考同一会话同一段的指向预览，隔段记录不干扰单独的好', async t => {
  const { db, data, agent } = makeHarness();
  const id = createSession(db, 'general');
  const app = Fastify();
  t.after(async () => { await app.close(); db.close(); });
  let sequence: unknown[] = [{ gloss: '你', confidence: .9, cues: point }];
  const recognize = createQwenGestureRecognizer({ apiKey: 'test', baseUrl: 'https://example.invalid', timeoutMs: 1000 },
    async () => Response.json({ choices: [{ message: { content: JSON.stringify({ sequence }) } }] }));
  await registerTranslationRoutes(app, { db, data, agent, config: loadConfig(), startedAt: Date.now(), llm: { provider: 'mock', model: 'local', configured: false } }, recognize);
  const group = crypto.randomUUID();
  const post = (stage: string, visionGroup = group) => app.inject({ method: 'POST', url: '/api/translation/recognize-sign',
    payload: { sessionId: id, visionGroup, stage, frames } });
  assert.equal((await post('vision_preview')).json().recognizedSequence[0].gloss, '你');
  sequence = ['你'];
  const failedPreview = (await post('vision_preview')).json();
  assert.equal(failedPreview.outputIssue, 'invalid_sequence');
  assert.equal(failedPreview.incompleteTurn, undefined);
  sequence = [{ gloss: '好', confidence: 1, greetingFrames: { startClear: true, thumb: 3 } }];
  const uncertain = (await post('vision_final')).json();
  assert.deepEqual(uncertain.recognizedSequence, []);
  assert.equal(uncertain.incompleteTurn.status, 'unsupported');
  assert.ok(uncertain.incompleteTurn.execution.steps.some((step: { message: string }) =>
    step.message.includes('预览') && step.message.includes('词序结构无效（sequence.0）')));
  assert.equal((await post('vision_final', crypto.randomUUID())).json().recognizedSequence[0].gloss, '好');
});

test('网关把退役模型名作为请求错误返回，不启动视觉调用', async t => {
  const { app } = await buildServer({ dbPath: ':memory:', logLevel: 'silent' });
  t.after(() => app.close());
  const result = await app.inject({
    method: 'POST', url: '/api/translation/recognize-sign',
    payload: { sessionId: 'schema-check', modelId: realtime, frames },
  });
  assert.equal(result.statusCode, 400);
  assert.equal(result.json().code, 'VALIDATION_ERROR');
});
