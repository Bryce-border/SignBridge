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
  assert.equal(result.outputIssue, undefined);
  assert.match(result.notice ?? '', /DASHSCOPE_API_KEY/);
});

test('流式文本数组在词条中间拆分也能按原顺序还原', async () => {
  const parts = [
    [{ type: 'text', text: '{"sequence":[{"gloss":"' }, { type: 'text', text: '你' }],
    [{ type: 'text', text: '们","confidence":0.9}]}' }],
  ];
  const events = parts.map(content => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }));
  events.push('data: {"choices":[],"usage":{"completion_tokens":39}}', 'data: [DONE]');
  const recognize = createQwenGestureRecognizer({
    apiKey: 'test', baseUrl: 'https://example.invalid', timeoutMs: 1000,
  }, async () => new Response(events.join('\n\n'), { headers: { 'content-type': 'text/event-stream' } }));
  const result = await recognize([], loadData(process.cwd()).signDictionary, 'vision_preview');
  assert.equal(result.recognizedSequence[0]?.gloss, '你们');
  assert.equal(result.call?.outputTokens, 39);
});

test('区分空回复、截断、无效 JSON、错误字段和合法空词序，保留每次用量', async () => {
  const cases = [
    { content: '', issue: 'empty_content' },
    { content: '{"sequence":', finish_reason: 'length', issue: 'truncated' },
    { content: '{"sequence":', issue: 'invalid_json' },
    { content: '{}', issue: 'invalid_sequence', field: 'sequence' },
    { content: '{"sequence":[{"gloss":"我","confidence":"高"}]}', issue: 'invalid_sequence', field: 'sequence.0.confidence' },
    { content: '{"sequence":[]}', issue: undefined },
  ];
  for (const sample of cases) {
    const recognize = createQwenGestureRecognizer({
      apiKey: 'test', baseUrl: 'https://example.invalid', timeoutMs: 1000,
    }, async () => Response.json({ choices: [{ message: { content: sample.content }, finish_reason: sample.finish_reason ?? 'stop' }],
      usage: { completion_tokens: 39 } }));
    const result = await recognize([], [], 'vision_preview');
    assert.equal(result.status, sample.issue ? 'unavailable' : 'uncertain');
    assert.equal(result.outputIssue, sample.issue);
    assert.deepEqual(result.recognizedSequence, []);
    assert.equal(result.call?.outputTokens, 39);
    if (sample.field) assert.ok(result.notice?.includes(sample.field));
  }
});

test('流式响应包损坏时丢弃局部识别，但保留尾包用量', async () => {
  const events = [
    'data: ' + JSON.stringify({ choices: [{ delta: { content: '{"sequence":[{"gloss":"我"}]}' } }] }),
    'data: {', 'data: {"choices":[],"usage":{"completion_tokens":39}}', 'data: [DONE]',
  ];
  const recognize = createQwenGestureRecognizer({
    apiKey: 'test', baseUrl: 'https://example.invalid', timeoutMs: 1000,
  }, async () => new Response(events.join('\n\n'), { headers: { 'content-type': 'text/event-stream' } }));
  const result = await recognize([], loadData(process.cwd()).signDictionary, 'vision_preview');
  assert.equal(result.outputIssue, 'invalid_response');
  assert.deepEqual(result.recognizedSequence, []);
  assert.equal(result.call?.outputTokens, 39);
});

test('第三个词的备选项独立解析，保留主词词序、同组有效备选及用量', async () => {
  const dictionary = loadData(process.cwd()).signDictionary;
  for (const item of ['您', null, 7, { gloss: '你', confidence: '高' }, '库外备选词']) {
    const sequence = [
      { gloss: '我', confidence: 0.94 }, { gloss: '爱', confidence: 0.89 },
      { gloss: '你们', confidence: 0.85, alternatives: [item, { gloss: '你好', confidence: 0.12 }] },
    ];
    const recognize = createQwenGestureRecognizer({
      apiKey: 'test', baseUrl: 'https://example.invalid', timeoutMs: 1000,
    }, async () => Response.json({ choices: [{ message: { content: JSON.stringify({ sequence }) } }],
      usage: { prompt_tokens: 7405, completion_tokens: 111, total_tokens: 7516 } }));
    const result = await recognize([], dictionary, 'vision_final');
    assert.equal(result.outputIssue, undefined);
    assert.equal(result.status, 'uncertain');
    assert.deepEqual(result.recognizedSequence.map(word => word.gloss), ['我', '爱', '你们']);
    const alternatives = result.recognizedSequence[2].alternatives;
    assert.deepEqual(alternatives.map(word => word.gloss), item === '您' ? ['你', '你好'] : ['你好']);
    assert.equal(alternatives.at(-1)?.confidence, 0.12);
    if (item !== '您') assert.match(result.notice ?? '', /备选/);
    assert.equal(result.call?.totalTokens, 7516);
  }
});

test('完全相同的重复帧不能作为整段动作识别', async () => {
  const recognize = createQwenGestureRecognizer({
    apiKey: 'test-key', baseUrl: 'https://example.invalid', timeoutMs: 1000,
  }, async () => { throw new Error('不应调用模型'); });
  const result = await recognize(Array(5).fill('data:image/jpeg;base64,AA=='), []);
  assert.equal(result.status, 'uncertain');
  assert.deepEqual(result.recognizedSequence, []);
});
