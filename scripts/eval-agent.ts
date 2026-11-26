/**
 * npm run eval
 * 用同一批样例跑「基线」和「Agent」，对比上下文与知识带来的差异。
 * 基线：只把 Gloss 拼成一句话，不看上下文、不看知识库。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import {
  createAgent,
  createMockProvider,
  createSession,
  loadData,
  migrate,
  seedDatabase,
} from '../services/agent-service/src/index';
import type { LlmClient } from '../services/agent-service/src/types';
import type { RecognitionResult, Scene } from '@signbridge/shared';

const root = process.cwd();
const data = loadData(root);
const cases = JSON.parse(readFileSync(join(root, 'data', 'eval', 'cases.json'), 'utf-8')).cases as Array<{
  id: string;
  scene: Scene;
  prelude?: Array<[string, number]>;
  gloss: Array<[string, number]>;
  expect: { clarify?: boolean; contains?: string; unsupported?: boolean };
}>;

const naive: LlmClient = {
  info: () => ({ provider: 'baseline', model: 'gloss-join', configured: true }),
  async reason(req) {
    const words = req.glosses.map((g) => g.gloss);
    const reply = `我想说：${words.join('、')}。`;
    return {
      candidates: [{ meaning: reply, evidenceIds: [] }],
      intent: null,
      entities: {},
      missingSlots: [],
      reply,
      degradation: { llm: 'mock' },
    };
  },
};

function makeAgent(withBaseline: boolean) {
  const db = new Database(':memory:');
  migrate(db as never);
  seedDatabase(db as never, data);
  return {
    db,
    agent: createAgent({
      db: db as never,
      data,
      llm: withBaseline ? naive : createMockProvider(),
    }),
  };
}

function recognition(sessionId: string, gloss: Array<[string, number]>): RecognitionResult {
  return {
    sessionId,
    recognitionMode: 'demo',
    source: 'demo',
    status: gloss.some(([, c]) => c < 0.55) ? 'uncertain' : 'success',
    glossSequence: gloss.map(([g, c]) => ({ gloss: g, confidence: c })),
    timestamp: Date.now(),
  };
}

interface Row {
  id: string;
  clarify: string;
  pass: string;
  ms: string;
  out: string;
}

async function run(withBaseline: boolean): Promise<Row[]> {
  const rows: Row[] = [];
  for (const c of cases) {
    const { db, agent } = makeAgent(withBaseline);
    const sid = createSession(db as never, c.scene);

    for (const step of c.prelude ?? []) {
      await agent.signToText({ sessionId: sid, recognition: recognition(sid, [step]) });
    }

    const started = Date.now();
    const res = await agent.signToText({ sessionId: sid, recognition: recognition(sid, c.gloss) });
    const ms = Date.now() - started;

    let pass = true;
    if (c.expect.clarify) pass = pass && res.status === 'needs_confirmation';
    if (c.expect.contains) pass = pass && Boolean(res.translation?.includes(c.expect.contains));
    if (c.expect.unsupported) pass = pass && res.status === 'unsupported';

    rows.push({
      id: c.id,
      clarify: res.status === 'needs_confirmation' ? 'Y' : '-',
      pass: pass ? 'PASS' : 'FAIL',
      ms: String(ms),
      out: res.translation ?? res.confirmationQuestion ?? res.notice ?? '—',
    });
    db.close();
  }
  return rows;
}

const base = await run(true);
const agentRows = await run(false);

const pad = (s: string, n: number) => {
  const w = [...s].reduce((acc, ch) => acc + (ch.charCodeAt(0) > 255 ? 2 : 1), 0);
  return s + ' '.repeat(Math.max(0, n - w));
};

console.log(
  pad('case', 7) + pad('scene', 10) + pad('基线', 6) + pad('Agent', 7) + pad('追问', 6) + pad('耗时', 7) + '输出',
);
console.log('-'.repeat(96));
for (let i = 0; i < cases.length; i += 1) {
  const c = cases[i];
  console.log(
    pad(c.id, 7) +
      pad(c.scene, 10) +
      pad(base[i].pass, 6) +
      pad(agentRows[i].pass, 7) +
      pad(agentRows[i].clarify, 6) +
      pad(agentRows[i].ms + 'ms', 7) +
      agentRows[i].out.slice(0, 46),
  );
}

const passCount = agentRows.filter((r) => r.pass === 'PASS').length;
const baseCount = base.filter((r) => r.pass === 'PASS').length;
console.log('-'.repeat(96));
console.log(`基线通过 ${baseCount}/${cases.length}，Agent 通过 ${passCount}/${cases.length}`);
