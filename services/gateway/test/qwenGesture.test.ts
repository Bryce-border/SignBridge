import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createQwenGestureRecognizer } from '../src/clients/qwenGesture';
import { loadData } from '@signbridge/agent-service';

test('多模态识别只返回词库词条并附带本地动作图信息', async () => {
  const data = loadData(process.cwd());
  const recognizer = createQwenGestureRecognizer({
    apiKey: 'test-key',
    baseUrl: 'https://example.invalid/v1',
    timeoutMs: 1000,
  }, async (_input, init) => {
    const request = JSON.parse(String(init?.body));
    assert.equal(request.model, 'qwen3.8-omni-flash');
    assert.equal(request.stream, true);
    assert.equal(request.stream_options.include_usage, true);
    assert.equal(request.modalities[0], 'text');
    assert.equal(request.messages[1].content.filter((part: { type: string }) => part.type === 'image_url').length, 3);
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({
        sequence: [{
          gloss: '你们',
          confidence: 0.86,
          alternatives: [{ gloss: '你', confidence: 0.14 }],
        }],
      }) } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  });

  const frames = [1, 2, 3].map((index) => `data:image/jpeg;base64,${index}`);
  const result = await recognizer(frames, data.signDictionary);

  assert.equal(result.status, 'uncertain');
  assert.equal(result.recognizedSequence[0]?.gloss, '你们');
  assert.equal(result.recognizedSequence[0]?.dictionaryAction.imagePath, 'images/nimen.jpg');
  assert.deepEqual(result.recognizedSequence[0]?.dictionaryAction.actionPhases.length, 2);
  assert.equal(result.recognizedSequence[0]?.alternatives[0]?.gloss, '你');
});

test('拼接分片返回的 JSON，保留流末尾报告的用量及未知分项', async () => {
  const events = ['{"sequence":[', '{"gloss":"你","confidence":0.88,"cues":{"hand":"平掌","motion":"指向对方","ending":"单动作结束"}}]}']
    .map((content) => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }));
  events.push('data: {"choices":[],"usage":{"total_tokens":123}}', 'data: [DONE]');
  const recognizer = createQwenGestureRecognizer({
    apiKey: 'test-key', baseUrl: 'https://example.invalid', timeoutMs: 1000,
  }, async () => new Response(events.join('\r\n\r\n'), { headers: { 'content-type': 'text/event-stream' } }));
  const result = await recognizer([], loadData(process.cwd()).signDictionary);
  assert.equal(result.recognizedSequence[0]?.gloss, '你');
  assert.equal(result.call?.totalTokens, 123);
  assert.equal(result.call?.inputTokens, null);
  assert.equal(result.call?.status, 'reported');
});

test('未配置服务密钥时返回明确的不可用状态', async () => {
  const recognizer = createQwenGestureRecognizer({
    apiKey: '',
    baseUrl: 'https://example.invalid/v1',
    timeoutMs: 1000,
  }, async () => {
    throw new Error('should not call remote provider');
  });

  const result = await recognizer([], []);
  assert.equal(result.status, 'unavailable');
  assert.equal(result.call?.status, 'local');
  assert.match(result.notice ?? '', /DASHSCOPE_API_KEY/);
});

test('完全相同的重复帧不能作为整段动作识别', async () => {
  const recognize = createQwenGestureRecognizer({
    apiKey: 'test-key', baseUrl: 'https://example.invalid', timeoutMs: 1000,
  }, async () => { throw new Error('不应调用模型'); });
  const result = await recognize(Array(5).fill('data:image/jpeg;base64,AA=='), []);
  assert.equal(result.status, 'uncertain');
  assert.deepEqual(result.recognizedSequence, []);
});
