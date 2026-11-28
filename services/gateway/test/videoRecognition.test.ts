import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { turnExecution } from '@signbridge/agent-service';
import { modelCall } from '@signbridge/shared';
import type { SignToTextResponse } from '@signbridge/shared';
import { makeHarness, rec } from '../../agent-service/test/helper';
import { createTfnetRecognizer } from '../src/clients/tfnetLocal';
import type { TfnetRecognition } from '../src/clients/tfnetLocal';
import { registerTranslationRoutes } from '../src/routes/translation';
import { registerVideoRecognitionRoutes } from '../src/routes/videoRecognition';
import { loadConfig } from '../src/config';

const llmInfo = { provider: 'mock', model: 'local', configured: false };

function fakeResult(patch: Partial<TfnetRecognition> = {}): TfnetRecognition {
  return {
    status: 'success', modelId: 'TFNet CE-CSL', glosses: ['我', '想', '喝', '水'], frames: 120, seconds: 1.5,
    call: modelCall('recognition', 'TFNet CE-CSL', Date.now(), true), ...patch,
  };
}

test('整段视频上传后返回本地识别词序，并记录 0 token 的本地调用', async t => {
  const { db, agent, data, session } = makeHarness();
  const id = session('general');
  const app = Fastify();
  t.after(async () => { await app.close(); db.close(); });
  const received: number[] = [];
  await registerVideoRecognitionRoutes(app, { db, agent, data, config: loadConfig(), llm: llmInfo, startedAt: Date.now() },
    async (video: Uint8Array) => { received.push(video.length); return fakeResult(); });
  const visionGroup = randomUUID();
  const response = await app.inject({
    method: 'POST',
    url: `/api/translation/recognize-video?sessionId=${id}&visionGroup=${visionGroup}`,
    headers: { 'content-type': 'application/octet-stream' },
    payload: Buffer.from([0, 1, 2, 3, 4]),
  });
  assert.equal(response.statusCode, 200, response.body);
  const body = response.json();
  assert.equal(body.status, 'success');
  assert.equal(body.visionGroup, visionGroup);
  assert.deepEqual(body.glosses, ['我', '想', '喝', '水']);
  assert.deepEqual(received, [5]);
  const execution = turnExecution(db, id, visionGroup);
  assert.deepEqual(execution?.calls.map(c => [c.stage, c.status, c.totalTokens]), [['recognition', 'local', 0]]);
  assert.ok(execution?.steps.some(step => step.stage === 'vision_recognized' && step.message.includes('我 / 想 / 喝 / 水')));
});

test('会话不存在时不调用识别器', async t => {
  const { db, agent, data } = makeHarness();
  const app = Fastify();
  t.after(async () => { await app.close(); db.close(); });
  let calls = 0;
  await registerVideoRecognitionRoutes(app, { db, agent, data, config: loadConfig(), llm: llmInfo, startedAt: Date.now() },
    async () => { calls++; return fakeResult(); });
  const response = await app.inject({
    method: 'POST',
    url: '/api/translation/recognize-video?sessionId=missing-session',
    headers: { 'content-type': 'application/octet-stream' },
    payload: Buffer.from([1, 2, 3]),
  });
  assert.ok(response.statusCode >= 400, response.body);
  assert.equal(calls, 0);
});

test('tfnet_cslr 来源的词序不受 50 词词库过滤，不会被判为未收录', async t => {
  const { db, agent, data, session } = makeHarness();
  const id = session('general');
  const app = Fastify();
  t.after(async () => { await app.close(); db.close(); });
  await registerTranslationRoutes(app, { db, agent, data, config: loadConfig(), llm: llmInfo, startedAt: Date.now() });
  const result = (await app.inject({
    method: 'POST', url: '/api/translation/sign-to-text',
    payload: { sessionId: id, recognition: rec(id, [['事', 0.9], ['禁止', 0.9]], { source: 'tfnet_cslr', recognitionMode: 'continuous' }) },
  })).json<SignToTextResponse>();
  assert.notEqual(result.errorCode, 'UNKNOWN_GLOSS');
  assert.deepEqual(result.inputGlosses, ['事', '禁止']);
});

test('TFNet 客户端区分成功、空词序、服务报错和连接失败', async () => {
  const config = { baseUrl: 'http://tfnet.invalid:8791/', timeoutMs: 1000 };
  let mode: 'ok' | 'empty' | 'error' | 'invalid' | 'down' = 'ok';
  let seenUrl = '';
  let seenType: string | null = null;
  const recognize = createTfnetRecognizer(config, (async (url: unknown, init?: RequestInit) => {
    seenUrl = String(url);
    seenType = new Headers(init?.headers).get('content-type');
    if (mode === 'down') throw new TypeError('fetch failed');
    if (mode === 'error') return Response.json({ error: 'RuntimeError: boom' }, { status: 422 });
    if (mode === 'invalid') return Response.json({ glosses: 'not-a-list' });
    return Response.json({ glosses: mode === 'empty' ? [] : ['你', '好'], frames: 90, seconds: 1.2 });
  }) as typeof fetch);
  const video = new Uint8Array([1, 2, 3]);

  const ok = await recognize(video);
  assert.equal(seenUrl, 'http://tfnet.invalid:8791/recognize');
  assert.equal(seenType, 'application/octet-stream');
  assert.equal(ok.status, 'success');
  assert.deepEqual(ok.glosses, ['你', '好']);
  assert.equal(ok.frames, 90);
  assert.equal(ok.call.status, 'local');
  assert.equal(ok.call.totalTokens, 0);

  mode = 'empty';
  const empty = await recognize(video);
  assert.equal(empty.status, 'uncertain');
  assert.deepEqual(empty.glosses, []);

  mode = 'error';
  const failed = await recognize(video);
  assert.equal(failed.status, 'unavailable');
  assert.match(failed.notice ?? '', /422/);

  mode = 'invalid';
  assert.equal((await recognize(video)).status, 'unavailable');

  mode = 'down';
  const down = await recognize(video);
  assert.equal(down.status, 'unavailable');
  assert.match(down.notice ?? '', /tfnet_server/);
});
