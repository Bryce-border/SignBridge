import type { Scene, RecognitionResult } from '@signbridge/shared';
import type { SqliteDb } from './db/types';
import { newId } from './util/id';
import { ensureContext } from './context/contextManager';
import { AgentError } from './errors';

export interface SessionRow {
  id: string;
  scene: string;
  status: string;
  created_at: string;
  updated_at: string;
}

export function createSession(db: SqliteDb, scene: Scene, clientId?: string | null): string {
  const id = newId('s');
  db.prepare(
    `INSERT INTO sessions (id, client_id, scene, status, created_at, updated_at)
     VALUES (?, ?, ?, 'active', datetime('now'), datetime('now'))`,
  ).run(id, clientId ?? null, scene);
  ensureContext(db, id, scene);
  return id;
}

export function getSession(db: SqliteDb, sessionId: string): SessionRow | undefined {
  return db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId) as SessionRow | undefined;
}

export function deleteSession(db: SqliteDb, sessionId: string, clientId: string): void {
  db.exec('BEGIN IMMEDIATE');
  try {
    const deleted = db.prepare('DELETE FROM sessions WHERE id = ? AND client_id = ?').run(sessionId, clientId);
    if (!deleted.changes) throw new AgentError('SESSION_NOT_FOUND');
    // 其他会话数据通过外键级联删除；这两张历史表没有会话外键。
    db.prepare('DELETE FROM recognition_events WHERE session_id = ?').run(sessionId);
    db.prepare('DELETE FROM translation_results WHERE session_id = ?').run(sessionId);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function recordRecognition(db: SqliteDb, rec: RecognitionResult): void {
  const result = db.prepare(
    `INSERT INTO recognition_events (id, session_id, mode, source, status, gloss_json, ts)
     SELECT ?, id, ?, ?, ?, ?, ? FROM sessions WHERE id = ?`,
  ).run(
    newId('r'),
    rec.recognitionMode,
    rec.source,
    rec.status,
    JSON.stringify(rec.glossSequence),
    rec.timestamp,
    rec.sessionId,
  );
  if (!result.changes) throw new AgentError('SESSION_NOT_FOUND');
}

export function persistTranslation(
  db: SqliteDb,
  sessionId: string,
  direction: 'sign2text' | 'text2sign',
  traceId: string,
  output: unknown,
  needsConfirmation: boolean,
): void {
  const result = db.prepare(
    `INSERT INTO translation_results (id, session_id, direction, trace_id, output_json, needs_confirmation)
     SELECT ?, id, ?, ?, ?, ? FROM sessions WHERE id = ?`,
  ).run(
    newId('tr'),
    direction,
    traceId,
    JSON.stringify(output),
    needsConfirmation ? 1 : 0,
    sessionId,
  );
  if (!result.changes) throw new AgentError('SESSION_NOT_FOUND');
}

export interface ResetCounts {
  conversations: number;
  translations: number;
  recognitions: number;
}

export function resetSession(db: SqliteDb, sessionId: string): ResetCounts {
  const counts = {
    conversations: (db.prepare('SELECT COUNT(*) AS n FROM conversations WHERE session_id = ?').get(sessionId) as any)?.n ?? 0,
    translations: (db.prepare('SELECT COUNT(*) AS n FROM translation_results WHERE session_id = ?').get(sessionId) as any)?.n ?? 0,
    recognitions: (db.prepare('SELECT COUNT(*) AS n FROM recognition_events WHERE session_id = ?').get(sessionId) as any)?.n ?? 0,
  };
  db.prepare('DELETE FROM conversations WHERE session_id = ?').run(sessionId);
  db.prepare('DELETE FROM translation_results WHERE session_id = ?').run(sessionId);
  db.prepare('DELETE FROM recognition_events WHERE session_id = ?').run(sessionId);
  db.prepare('DELETE FROM execution_events WHERE session_id = ?').run(sessionId);
  db.prepare('DELETE FROM vision_turns WHERE session_id = ?').run(sessionId);
  db.prepare('DELETE FROM memories WHERE session_id = ?').run(sessionId);
  db.prepare(
    `UPDATE session_context SET topic = NULL, intent = NULL, entities_json = '{}', updated_at = datetime('now')
     WHERE session_id = ?`,
  ).run(sessionId);
  return counts;
}
