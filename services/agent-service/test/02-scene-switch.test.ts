import { test } from 'node:test';
import assert from 'node:assert/strict';
import { switchScene } from '../src/index';
import { makeHarness, rec } from './helper';

test('用例02：同一个 Gloss 切换场景后，命中的知识与译文都要变化', async () => {
  const h = makeHarness();
  const sid = h.session('hospital');

  const hospital = await h.agent.signToText({
    sessionId: sid,
    recognition: rec(sid, [['在哪里', 0.83]]),
  });
  const hospitalEvidence = hospital.evidence.map((e) => e.id).sort().join(',');

  switchScene(h.db, sid, 'campus');

  const campus = await h.agent.signToText({
    sessionId: sid,
    recognition: rec(sid, [['在哪里', 0.83]]),
  });
  const campusEvidence = campus.evidence.map((e) => e.id).sort().join(',');

  assert.notEqual(hospitalEvidence, campusEvidence, '两个场景应命中不同知识条目');
  assert.ok(campusEvidence.includes('camp_'), '校园场景应命中 camp_ 前缀的知识');
  assert.ok(hospitalEvidence.includes('hosp_'), '医院场景应命中 hosp_ 前缀的知识');

  const hospitalTop = hospital.candidates[0]?.meaning ?? '';
  const campusTop = campus.candidates[0]?.meaning ?? '';
  assert.notEqual(hospitalTop, campusTop, '同一输入在不同场景下应给出不同解释');
});
