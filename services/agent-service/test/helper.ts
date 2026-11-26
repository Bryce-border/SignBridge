import Database from 'better-sqlite3';
import type { RecognitionResult, Scene } from '@signbridge/shared';
import {
  createAgent,
  createSession,
  createMockProvider,
  loadData,
  migrate,
  seedDatabase,
} from '../src/index';
import type { Agent, LlmClient } from '../src/index';

export const DATA_ROOT = process.cwd();

export interface Harness {
  db: any;
  data: ReturnType<typeof loadData>;
  agent: Agent;
  events: Array<{ stage: string; message: string }>;
  session: (scene?: Scene) => string;
}

export function makeHarness(opts: { llm?: LlmClient } = {}): Harness {
  const db = new Database(':memory:');
  migrate(db as any);
  const data = loadData(DATA_ROOT);
  seedDatabase(db as any, data);

  const events: Array<{ stage: string; message: string }> = [];
  const agent = createAgent({
    db: db as any,
    data,
    llm: opts.llm ?? createMockProvider(),
    emit: (e) => events.push(e),
  });

  return {
    db,
    data,
    agent,
    events,
    session: (scene: Scene = 'hospital') => createSession(db as any, scene),
  };
}

export function rec(
  sessionId: string,
  glosses: Array<[string, number]>,
  patch: Partial<RecognitionResult> = {},
): RecognitionResult {
  return {
    sessionId,
    recognitionMode: 'demo',
    source: 'demo',
    status: 'success',
    glossSequence: glosses.map(([gloss, confidence]) => ({ gloss, confidence })),
    timestamp: Date.now(),
    ...patch,
  };
}
