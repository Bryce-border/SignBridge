import type { ExecutionStep, ModelCall, TurnExecution } from '@signbridge/shared';
import { modelCall, summarizeUsage } from '@signbridge/shared';
import type { SqliteDb } from './db/types';
import type { AgentDeps, ReasoningRequest } from './types';
import { AgentError } from './errors';

export function recordExecution(db: SqliteDb, sessionId: string, traceId: string, kind: 'step' | 'call' | 'dictionary', value: unknown) {
  const result = db.prepare('INSERT INTO execution_events(session_id, trace_id, kind, payload) SELECT id, ?, ?, ? FROM sessions WHERE id = ?')
    .run(traceId, kind, JSON.stringify(value), sessionId);
  if (!result.changes) throw new AgentError('SESSION_NOT_FOUND');
}

export function linkVisionTurn(db: SqliteDb, sessionId: string, group: string, traceId: string) {
  db.prepare('INSERT OR IGNORE INTO vision_turns(session_id,vision_group,trace_id) VALUES (?,?,?)').run(sessionId, group, traceId);
}

export function turnExecution(db: SqliteDb, sessionId: string, traceId: string): TurnExecution | undefined {
  const rows = db.prepare(`
    SELECT kind, payload FROM execution_events WHERE session_id = ?
      AND (trace_id = ? OR trace_id = (SELECT vision_group FROM vision_turns WHERE session_id = ? AND trace_id = ?))
    ORDER BY id
  `).all(sessionId, traceId, sessionId, traceId);
  if (!rows.length) return;
  const steps: ExecutionStep[] = [];
  const calls: ModelCall[] = [];
  let dictionarySize: number | undefined;
  for (const row of rows) {
    const value = JSON.parse(row.payload);
    if (row.kind === 'step') steps.push(value);
    else if (row.kind === 'call') calls.push(value);
    else dictionarySize = value;
  }
  steps.sort((a, b) => a.at - b.at);
  calls.sort((a, b) => a.at - b.at);
  const starts = steps.map((s) => s.at).concat(calls.map((c) => c.at));
  const ends = steps.map((s) => s.at).concat(calls.map((c) => c.at + c.durationMs));
  const durationMs = starts.length ? Math.max(...ends) - Math.min(...starts) : 0;
  return { steps, calls, dictionarySize, durationMs, usage: summarizeUsage(calls) };
}

export function sessionUsage(db: SqliteDb, sessionId: string) {
  const calls: ModelCall[] = db.prepare("SELECT payload FROM execution_events WHERE session_id=? AND kind='call'")
    .all(sessionId).map((row) => JSON.parse(row.payload));
  const { legacy } = db.prepare(`SELECT COUNT(*) AS legacy FROM translation_results t WHERE t.session_id=?
    AND NOT EXISTS(SELECT 1 FROM execution_events e WHERE e.session_id=t.session_id AND e.trace_id=t.trace_id)`).get(sessionId);
  return summarizeUsage(calls, legacy);
}

export async function reasonForTurn(deps: AgentDeps, sessionId: string, traceId: string, request: ReasoningRequest) {
  const start = Date.now();
  let observed = false;
  const observe = (call: ModelCall) => {
    observed = true;
    recordExecution(deps.db, sessionId, traceId, 'call', call);
  };
  try {
    return await deps.llm.reason(request, observe);
  } finally {
    if (!observed) {
      const info = deps.llm.info();
      observe(modelCall('language', info.model, start, info.provider === 'mock'));
    }
  }
}
