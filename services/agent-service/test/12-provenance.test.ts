import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHarness, rec } from './helper';

test('用例12：Demo 输入必须保留来源标记，不得伪装成实时识别', async () => {
  const h = makeHarness();
  const sid = h.session('hospital');

  await h.agent.signToText({
    sessionId: sid,
    recognition: rec(sid, [['医院', 0.92]], {
      source: 'demo',
      recognitionMode: 'demo',
      modelMeta: { modelId: 'demo-script' },
    }),
  });

  const row = h.db
    .prepare('SELECT source, mode FROM recognition_events WHERE session_id = ? ORDER BY rowid DESC LIMIT 1')
    .get(sid) as { source: string; mode: string };

  assert.equal(row.source, 'demo');
  assert.equal(row.mode, 'demo');

  const stages = h.events.map((e) => e.stage);
  assert.ok(stages.includes('recognition_received'));
  assert.ok(stages.includes('context_updated'));
});
