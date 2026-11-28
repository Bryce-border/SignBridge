import assert from 'node:assert/strict';
import { test } from 'node:test';
import Fastify from 'fastify';
import { ZodError } from 'zod';
import {
  AgentError, createMockProvider, createSession, deleteSession, linkVisionTurn,
  persistTranslation, recordRecognition, saveMemory,
} from '@signbridge/agent-service';
import { makeHarness, rec } from '../../agent-service/test/helper';
import { registerSessionRoutes } from '../src/routes/session';

test('仅所属浏览器可以删除会话，并原子清除正文、记忆、识别、翻译及用量', async t => {
  const { db, agent } = makeHarness();
  const app = Fastify();
  app.setErrorHandler((error, _req, reply) =>
    reply.code(error instanceof AgentError ? error.httpStatus : error instanceof ZodError ? 400 : 500).send());
  await registerSessionRoutes(app, { db });
  t.after(async () => { await app.close(); db.close(); });
  const target = createSession(db, 'general', 'owner');
  const other = createSession(db, 'general', 'owner');
  const legacy = createSession(db, 'general');
  for (const id of [target, other]) {
    await agent.textToSign({ sessionId: id, text: '我要喝水' });
    const result = await agent.signToText({ sessionId: id, recognition: rec(id, [['你', 0.9]]) });
    linkVisionTurn(db, id, 'capture', result.traceId);
    saveMemory(db, id, 'test', '这段对话的记忆', true);
  }
  const tables = ['session_context', 'conversations', 'memories', 'execution_events', 'vision_turns',
    'recognition_events', 'translation_results'];
  const counts = (id: string) => tables.map(table =>
    db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE session_id=?`).get(id).n);
  const initial = counts(target);
  const untouched = counts(other);
  assert.ok(initial.every(n => n > 0));
  const remove = (id: string, owner?: string) =>
    app.inject({ method: 'DELETE', url: '/api/session/' + id + (owner ? '?clientId=' + owner : '') });
  assert.equal((await remove(target, 'wrong')).statusCode, 404);
  assert.equal((await remove(target)).statusCode, 400);
  assert.equal((await remove(legacy, 'owner')).statusCode, 404);
  assert.deepEqual(counts(target), initial);

  db.exec("CREATE TRIGGER refuse_cleanup BEFORE DELETE ON translation_results BEGIN SELECT RAISE(ABORT,'simulated failure'); END");
  assert.equal((await remove(target, 'owner')).statusCode, 500);
  assert.deepEqual(counts(target), initial);
  assert.equal((await app.inject('/api/session/' + target)).statusCode, 200);
  db.exec('DROP TRIGGER refuse_cleanup');

  const success = await remove(target, 'owner');
  assert.equal(success.statusCode, 204);
  assert.equal(success.body, '');
  assert.deepEqual(counts(target), tables.map(() => 0));
  assert.deepEqual(counts(other), untouched);
  assert.equal((await remove(target, 'owner')).statusCode, 404);
  assert.equal((await app.inject('/api/session/' + target + '/transcript?clientId=owner')).statusCode, 404);
  const history = (await app.inject('/api/session/history?clientId=owner')).json();
  assert.deepEqual(history.map((s: { sessionId: string }) => s.sessionId), [other]);
});

test('删除会话时尚未完成的语言调用不能重新写入会话或产生孤立结果', async t => {
  const mock = createMockProvider();
  let start!: () => void;
  let release!: () => void;
  const started = new Promise<void>(resolve => { start = resolve; });
  const paused = new Promise<void>(resolve => { release = resolve; });
  const { db, agent } = makeHarness({ llm: {
    ...mock, async reason(input) { start(); await paused; return mock.reason(input); },
  } });
  t.after(() => db.close());
  const id = createSession(db, 'general', 'owner');
  const recognition = rec(id, [['你', 0.9]]);
  const pending = agent.signToText({ sessionId: id, recognition });
  await started;
  deleteSession(db, id, 'owner');
  release();
  const missing = (error: unknown) => error instanceof AgentError && error.code === 'SESSION_NOT_FOUND';
  await assert.rejects(pending, missing);
  assert.throws(() => recordRecognition(db, recognition), missing);
  assert.throws(() => persistTranslation(db, id, 'sign2text', 'late', {}, false), missing);
  for (const table of ['conversations', 'execution_events', 'translation_results', 'recognition_events']) {
    assert.equal(db.prepare(`SELECT COUNT(*) n FROM ${table} WHERE session_id=?`).get(id).n, 0);
  }
});
