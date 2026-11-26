import { test } from 'node:test';
import assert from 'node:assert/strict';
import { retrieveMemories, saveMemory } from '../src/index';
import { makeHarness } from './helper';

test('用例10：用户拒绝保存的记忆不得参与检索', async () => {
  const h = makeHarness();
  const sid = h.session('hospital');

  saveMemory(h.db, sid, 'preference', '用户偏好左侧入座', false, 0.9);
  saveMemory(h.db, sid, 'preference', '用户是第一次来这家医院', true, 0.6);

  const memories = retrieveMemories(h.db, sid, 10);
  assert.equal(memories.length, 1, '只应检索到已授权的记忆');
  assert.equal(memories[0].content, '用户是第一次来这家医院');
});
