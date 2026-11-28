import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPinia, setActivePinia } from 'pinia';
import Fastify from 'fastify';
import { AgentError } from '@signbridge/agent-service';
import { makeHarness } from '../../../services/agent-service/test/helper';
import { registerSessionRoutes } from '../../../services/gateway/src/routes/session';
import { useSessionStore } from '../src/stores/session';
import { useConversationStore } from '../src/stores/conversation';

test('删除旧会话保留当前输入，删除当前会话等待在途回合，删除最后一条可继续沟通', async t => {
  const { db, agent } = makeHarness();
  const app = Fastify();
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof AgentError) return reply.code(err.httpStatus).send({ code: err.code, message: err.message });
    return reply.code(500).send();
  });
  await registerSessionRoutes(app, { db });
  t.after(async () => { await app.close(); db.close(); });
  const storage = new Map<string, string>();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  } });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  let offline = false;
  const deletes: string[] = [];
  t.mock.method(globalThis, 'fetch', async (path: string, init?: RequestInit) => {
    const method = (init?.method ?? 'GET') as 'GET' | 'POST' | 'DELETE';
    if (method === 'DELETE') {
      if (offline) throw new Error('离线');
      deletes.push(path);
    }
    const response = await app.inject({ method, url: path, payload: init?.body as string | undefined,
      headers: init?.headers as Record<string, string> });
    return new Response(response.body || null, { status: response.statusCode });
  });

  setActivePinia(createPinia());
  const session = useSessionStore();
  const conversation = useConversationStore();
  await session.init();
  const oldest = session.sessionId!;
  await session.create();
  const previous = session.sessionId!;
  await agent.textToSign({ sessionId: previous, text: '我要喝水' });
  await session.create();
  const current = session.sessionId!;
  conversation.addStaff('当前对话', '普通话');
  offline = true;
  await assert.rejects(session.remove(oldest), /离线/);
  assert.equal(session.history.length, 3);
  offline = false;
  await session.remove(oldest);
  assert.equal(session.sessionId, current);
  assert.equal(conversation.messages[0].text, '当前对话');

  let finish!: () => void;
  const pending = session.trackTurn(current, new Promise<void>(resolve => { finish = resolve; }));
  const deletion = session.remove(current);
  assert.equal(session.deletingId, current);
  assert.equal(await session.open(previous), false);
  await session.remove(current);
  assert.equal(deletes.length, 1);
  finish();
  await Promise.all([deletion, pending]);
  assert.equal(deletes.length, 2);
  assert.equal(session.sessionId, previous);
  assert.equal(conversation.messages[0].text, '我要喝水');

  // 模拟另一标签页先删掉最后一条。此标签页收到 404 后同样清理并新建。
  const clientId = storage.get('signbridge.historyClient.v1');
  await app.inject({ method: 'DELETE', url: `/api/session/${previous}?clientId=${clientId}` });
  await session.remove(previous);
  assert.ok(session.sessionId && session.sessionId !== previous);
  assert.equal(storage.get('signbridge.sessionId.v2'), session.sessionId);
  assert.equal(conversation.messages.length, 0);
  assert.deepEqual(session.history.map(item => item.sessionId), [session.sessionId]);
});
