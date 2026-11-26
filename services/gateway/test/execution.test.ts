import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { createPinia, setActivePinia } from 'pinia';
import { createLlmClient, createSession, resetSession } from '@signbridge/agent-service';
import type { SessionTranscript, SignToTextResponse } from '@signbridge/shared';
import { makeHarness, rec } from '../../agent-service/test/helper';
import { useConversationStore } from '../../../apps/frontend/src/stores/conversation';
import { createQwenGestureRecognizer } from '../src/clients/qwenGesture';
import { registerSessionRoutes } from '../src/routes/session';
import { registerTranslationRoutes } from '../src/routes/translation';
import { loadConfig } from '../src/config';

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
