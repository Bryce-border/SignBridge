import assert from 'node:assert/strict';
import { test } from 'node:test';
import Fastify from 'fastify';
import { createPinia, setActivePinia } from 'pinia';
import type { SessionTranscript, SessionHistoryItem } from '@signbridge/shared';
import { AgentError, createSession, switchScene } from '@signbridge/agent-service';
import { makeHarness, rec } from '../../agent-service/test/helper';
import { useConversationStore } from '../../../apps/frontend/src/stores/conversation';
import { useSessionStore } from '../../../apps/frontend/src/stores/session';
import { registerSessionRoutes } from '../src/routes/session';

test('旧会话按浏览器归属恢复全部回合、图解和确认，且仍能续聊', async (t) => {
  const { db, agent } = makeHarness();
  const app = Fastify();
  await registerSessionRoutes(app, { db });
  app.setErrorHandler((err, _req, reply) => reply.status(err instanceof AgentError ? err.httpStatus : 500).send());
  t.after(async () => { await app.close(); db.close(); });

  const legacy = createSession(db, 'general');
  const unclaimed = createSession(db, 'general');
  const other = createSession(db, 'general', 'other-browser');
  for (let i = 0; i < 6; i++) await agent.textToSign({ sessionId: legacy, text: '我要喝水' });
  const pending = await agent.signToText({
    sessionId: legacy, recognition: rec(legacy, [['你们', 0.4]], { status: 'uncertain' }),
  });
  assert.equal(pending.status, 'needs_confirmation');
  const claim = (id: string, clientId: string) => app.inject({
    method: 'POST', url: `/api/session/${id}/claim`, payload: { clientId },
  });
  assert.equal((await claim(legacy, 'this-browser')).statusCode, 200);
  assert.equal((await claim(legacy, 'other-browser')).statusCode, 404);
  assert.equal((await claim(other, 'this-browser')).statusCode, 404);
  const created = (await app.inject({
    method: 'POST', url: '/api/session', payload: { clientId: 'this-browser' },
  })).json().sessionId;
  const list = (await app.inject('/api/session/history?clientId=this-browser')).json<SessionHistoryItem[]>();
  assert.deepEqual(new Set(list.map((item) => item.sessionId)), new Set([legacy, created]));
  assert.equal(list.find((item) => item.sessionId === legacy)?.title, '我要喝水');
  for (const id of [other, unclaimed]) {
    assert.equal((await app.inject(`/api/session/${id}/transcript?clientId=this-browser`)).statusCode, 404);
  }

  const transcript = async () => (await app.inject(
    `/api/session/${legacy}/transcript?clientId=this-browser`,
  )).json<SessionTranscript>();
  const detail = await transcript();
  assert.equal(detail.snapshot.recent.length, 10);
  assert.ok(detail.turns.length > 10);
  setActivePinia(createPinia());
  const chat = useConversationStore();
  chat.restore(detail);
  assert.equal(chat.messages.filter((message) => message.role === 'staff').length, 6);
  assert.equal(chat.messages[0].text, '我要喝水');
  assert.ok(chat.messages[0].dictionaryActions?.some((action) => action.imagePath || action.composedFrom?.length));
  assert.equal(chat.pending?.traceId, pending.traceId);
  const choice = pending.candidates[0].meaning;
  await agent.confirmAnswer(legacy, choice, pending.traceId);
  await agent.textToSign({ sessionId: legacy, text: '谢谢' });
  chat.restore(await transcript());
  assert.equal(chat.pending, null);
  assert.ok(chat.messages.some((message) => message.role === 'signer' && message.text === choice));
  assert.equal(chat.messages.filter((message) => message.role === 'staff').at(-1)?.text, '谢谢');
});

test('刷新恢复当前会话，来回切换时等待上一轮落库', async (t) => {
  const { db, agent } = makeHarness();
  const app = Fastify();
  await registerSessionRoutes(app, { db });
  t.after(async () => { await app.close(); db.close(); });

  const storage = new Map<string, string>();
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
  });
  t.after(() => {
    if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  t.mock.method(globalThis, 'fetch', async (path: string, init?: RequestInit) => {
    const response = await app.inject({
      method: init?.method === 'POST' ? 'POST' : init?.method === 'PATCH' ? 'PATCH' : 'GET', url: path,
      headers: { 'content-type': 'application/json' }, payload: init?.body as string | undefined,
    });
    return new Response(response.body, { status: response.statusCode });
  });

  setActivePinia(createPinia());
  const session = useSessionStore();
  await session.init();
  const original = session.sessionId!;
  let finish!: () => void;
  const pause = new Promise<void>((resolve) => { finish = resolve; });
  const lateResult = session.trackTurn(original, pause.then(() => agent.textToSign({ sessionId: original, text: '我要喝水' })));
  await session.create();
  assert.notEqual(session.sessionId, original);
  assert.equal(useConversationStore().messages.length, 0);
  const reopen = session.open(original);
  assert.ok(session.switching);
  assert.notEqual(session.sessionId, original);
  finish();
  await lateResult;
  await reopen;
  assert.equal(useConversationStore().messages[0].text, '我要喝水');
  switchScene(db, original, 'hospital');
  setActivePinia(createPinia());
  const refreshed = useSessionStore();
  await refreshed.init();
  assert.equal(refreshed.sessionId, original);
  assert.equal(refreshed.scene, 'general');
  assert.equal(refreshed.history.length, 2);
  assert.equal(useConversationStore().messages.length, 1);
});
