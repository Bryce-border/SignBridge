import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { createPinia, setActivePinia } from 'pinia';
import { createLlmClient, createSession, resetSession } from '@signbridge/agent-service';
import type { SessionTranscript, SignRecognitionResponse, SignToTextResponse } from '@signbridge/shared';
import { makeHarness, rec } from '../../agent-service/test/helper';
import { useConversationStore } from '../../../apps/frontend/src/stores/conversation';
import { createQwenGestureRecognizer } from '../src/clients/qwenGesture';
import { registerSessionRoutes } from '../src/routes/session';
import { registerTranslationRoutes } from '../src/routes/translation';
import { loadConfig } from '../src/config';

test('最终拆出想、要时保留分步动作图和词序，语言整理不混入预览词', async t => {
  const llm = createLlmClient({ provider: 'openai', model: 'deepseek-v4.1-flash',
    baseUrl: 'https://example.invalid', apiKey: 'test', timeoutMs: 1000, temperature: 0 });
  const languageInputs: string[][] = [];
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    const request = JSON.parse(String(init.body));
    languageInputs.push(JSON.parse(request.messages[1].content).手语词序);
    return Response.json({ choices: [{ message: { content: '{"reply":"想要。"}' } }] });
  });
  const { db, agent, data, session } = makeHarness({ llm });
  const id = session('general');
  const app = Fastify();
  t.after(async () => { await app.close(); db.close(); });
  let modelWords = ['你们'];
  const recognize = createQwenGestureRecognizer({ baseUrl: 'https://example.invalid', apiKey: 'test', timeoutMs: 1000 },
    async () => Response.json({ choices: [{ message: { content: JSON.stringify({
      sequence: modelWords.map(gloss => ({ gloss, confidence: 0.95 })),
    }) } }] }));
  await registerTranslationRoutes(app, { db, agent, data, config: loadConfig(), llm: llm.info(), startedAt: Date.now() }, recognize);
  const visionGroup = randomUUID();
  const frames = ['AA==', 'AQ==', 'Aw=='].map(frame => 'data:image/jpeg;base64,' + frame);
  const vision = async (stage: string) => (await app.inject({ method: 'POST', url: '/api/translation/recognize-sign',
    payload: { sessionId: id, stage, visionGroup, frames } })).json<SignRecognitionResponse>();
  assert.equal((await vision('vision_preview')).recognizedSequence[0].gloss, '你们');
  modelWords = ['想', '要'];
  const final = await vision('vision_final');
  assert.deepEqual(final.unmatchedGlosses, []);
  assert.equal(final.status, 'success');
  assert.equal(final.incompleteTurn, undefined);
  // 「想」在 core.json 里有独立词条，独立词条优先于 daily-50 的组成词，取自己的线描图；
  // 「要」还没有独立词条，仍沿用「想要」的第二张分步图。
  assert.deepEqual(final.recognizedSequence.map(w => [w.gloss, w.dictionaryAction.matchType, w.dictionaryAction.imagePath]), [
    ['想', 'exact', 'images/sign-4749.jpg'], ['要', 'component', 'images/xiangyao-2.jpg'],
  ]);
  const glosses: Array<[string, number]> = final.recognizedSequence.map(w => [w.gloss, w.confidence]);
  const result = (await app.inject({ method: 'POST', url: '/api/translation/sign-to-text',
    payload: { sessionId: id, visionGroup, recognition: rec(id, glosses, { source: 'qwen_multimodal', status: final.status }) },
  })).json<SignToTextResponse>();
  assert.deepEqual(languageInputs, [['想', '要']]);
  assert.equal(result.translation, '想要。');
  assert.deepEqual(result.execution?.calls.map(c => c.stage), ['vision_preview', 'vision_final', 'language']);
});

test('最终回复含不可用备选时，主词仍进入语言整理并请求用户确认', async t => {
  const llm = createLlmClient({ provider: 'openai', model: 'deepseek-v4.1-flash',
    baseUrl: 'https://example.invalid', apiKey: 'test', timeoutMs: 1000, temperature: 0 });
  const language = t.mock.method(globalThis, 'fetch', async () => Response.json({
    choices: [{ message: { content: '{"reply":"我爱你们"}' } }], usage: { total_tokens: 32 },
  }));
  const { db, agent, data, session } = makeHarness({ llm });
  const id = session('general');
  const app = Fastify();
  t.after(async () => { await app.close(); db.close(); });
  const sequence = [
    { gloss: '我', confidence: 0.92 }, { gloss: '爱', confidence: 0.9 }, { gloss: '你们', confidence: 0.85, alternatives: [null] },
  ];
  const recognize = createQwenGestureRecognizer({ baseUrl: 'https://example.invalid', apiKey: 'test', timeoutMs: 1000 },
    async () => Response.json({ choices: [{ message: { content: JSON.stringify({ sequence }) } }], usage: { total_tokens: 7516 } }));
  await registerTranslationRoutes(app, { db, agent, data, config: loadConfig(), llm: llm.info(), startedAt: Date.now() }, recognize);
  const visionGroup = randomUUID();
  const frames = ['AA==', 'AQ==', 'Aw=='].map(frame => 'data:image/jpeg;base64,' + frame);
  const final = (await app.inject({ method: 'POST', url: '/api/translation/recognize-sign',
    payload: { sessionId: id, visionGroup, stage: 'vision_final', frames } })).json<SignRecognitionResponse>();
  assert.equal(final.status, 'uncertain');
  assert.equal(final.incompleteTurn, undefined);
  const glosses: Array<[string, number]> = final.recognizedSequence.map(word => [word.gloss, word.confidence]);
  const result = (await app.inject({ method: 'POST', url: '/api/translation/sign-to-text',
    payload: { sessionId: id, visionGroup, recognition: rec(id, glosses, { source: 'qwen_multimodal', status: final.status }) },
  })).json<SignToTextResponse>();
  assert.deepEqual(result.inputGlosses, ['我', '爱', '你们']);
  assert.equal(language.mock.callCount(), 1);
  assert.equal(result.status, 'needs_confirmation');
  assert.match(result.confirmationQuestion ?? '', /我爱你们/);
  assert.ok(result.execution?.steps.some(step => step.message.includes('我 / 爱 / 你们') && step.message.includes('备选')));
  assert.equal(result.execution?.usage.totalTokens, 7516 + 32);
});

test('预览、最终识别、语言整理按回合与会话分别合计；本地检索及旧记录分别标明', async (t) => {
  const llm = createLlmClient({ provider: 'openai', baseUrl: 'https://example.invalid', apiKey: 'test', model: 'deepseek-test',
    timeoutMs: 1000, temperature: 0 });
  let malformed = false;
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    model: 'deepseek-test', usage: { prompt_tokens: 20, completion_tokens: 4, total_tokens: 24 },
    choices: [{ message: { content: malformed ? 'invalid' : '{"reply":"你","candidates":[{"meaning":"你"}]}' } }],
  }));
  const { db, agent, data } = makeHarness({ llm });
  const id = createSession(db, 'general', 'test-client');
  const other = createSession(db, 'general', 'other-client');
  const app = Fastify();
  t.after(async () => { await app.close(); db.close(); });
  await registerSessionRoutes(app, { db });
  let unclear = false;
  const recognize = createQwenGestureRecognizer({ baseUrl: 'https://example.invalid', apiKey: 'test', timeoutMs: 1000 },
    async () => unclear ? Response.json({ choices: [{ message: { content: '{"sequence":[]}' } }] }) : Response.json({
      usage: { total_tokens: 12 }, choices: [{ message: { content: '{"sequence":[{"gloss":"你","confidence":0.9,"cues":{"hand":"食指","motion":"指向对方","ending":"单动作结束"}}]}' } }],
    }));
  await registerTranslationRoutes(app, { db, agent, data, config: loadConfig(), llm: llm.info(), startedAt: Date.now() }, recognize);
  const group = randomUUID();
  const vision = (stage: string) => app.inject({ method: 'POST', url: '/api/translation/recognize-sign',
    payload: { sessionId: id, stage, visionGroup: group, frames: ['AA==', 'AQ==', 'Aw=='].map((f) => 'data:image/jpeg;base64,' + f) } });
  assert.equal((await vision('vision_final')).statusCode, 200);
  const signed = (await app.inject({ method: 'POST', url: '/api/translation/sign-to-text', payload: {
    sessionId: id, visionGroup: group, recognition: rec(id, [['你', 0.9]], { source: 'qwen_multimodal' }),
  } })).json<SignToTextResponse>();
  assert.equal(signed.execution?.usage.totalTokens, 36);
  assert.equal(signed.execution?.usage.missingInputCalls, 1);

  // 浏览器取消预览或先显示最终回复时，服务端仍可能稍后收到前一请求的计费信息。
  await vision('vision_preview');
  const lookup = await agent.textToSign({ sessionId: id, text: '我要喝水' });
  assert.equal(lookup.execution?.usage.localCalls, 1);
  assert.equal(lookup.execution?.usage.totalTokens, 0);
  assert.equal(lookup.execution?.dictionarySize, data.signDictionary.length);
  assert.ok(lookup.execution?.steps.some((s) => s.stage === 'dictionary_retrieved' && s.detail?.ids?.includes('我')));
  const transcript = (await app.inject(`/api/session/${id}/transcript?clientId=test-client`)).json<SessionTranscript>();
  setActivePinia(createPinia());
  const chat = useConversationStore();
  chat.restore(transcript);
  const recovered = chat.messages.find((message) => message.traceId === signed.traceId);
  assert.deepEqual(recovered?.execution?.calls.map((c) => c.stage), ['vision_final', 'language', 'vision_preview']);
  assert.equal(recovered?.execution?.usage.totalTokens, 48);
  assert.equal(transcript.snapshot.usage?.totalTokens, 48);
  assert.equal(transcript.snapshot.usage?.missingInputCalls, 2);
  assert.equal(transcript.snapshot.usage?.inputTokens, 20);
  assert.equal(transcript.snapshot.usage?.reportedCalls, 3);
  assert.equal((await app.inject(`/api/session/${other}`)).json().usage.totalTokens, 0);
  const detail = (await app.inject(`/api/session/${id}/execution/${signed.traceId}?clientId=test-client`)).json();
  assert.equal(detail.execution.usage.totalTokens, 48);
  malformed = true;
  const fallback = await agent.signToText({ sessionId: id, recognition: rec(id, [['你', 0.9]], { source: 'manual' }) });
  assert.equal(fallback.execution?.usage.totalTokens, 24);
  assert.equal(fallback.execution?.usage.localCalls, 2);
  assert.equal(fallback.degradation.llm, 'invalid_output');
  db.prepare('DELETE FROM execution_events WHERE session_id=? AND trace_id=?').run(id, lookup.traceId);
  assert.equal((await app.inject(`/api/session/${id}`)).json().usage.legacyTurns, 1);
  unclear = true;
  const failedCapture = await app.inject({ method: 'POST', url: '/api/translation/recognize-sign',
    payload: { sessionId: id, stage: 'vision_final', visionGroup: randomUUID(),
      frames: ['AA==', 'AQ==', 'Aw=='].map((f) => 'data:image/jpeg;base64,' + f) } });
  const incomplete = failedCapture.json().incompleteTurn;
  assert.equal(incomplete.status, 'unsupported');
  assert.equal(incomplete.execution.calls[0].status, 'unreported');
  assert.equal(incomplete.execution.usage.missingTotalCalls, 1);
  chat.restore((await app.inject(`/api/session/${id}/transcript?clientId=test-client`)).json());
  assert.ok(chat.messages.find((m) => m.traceId === incomplete.traceId && m.role === 'system'));
  resetSession(db, id);
  assert.equal((await app.inject(`/api/session/${id}`)).json().usage.reportedCalls, 0);
});
