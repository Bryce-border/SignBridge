import type { Scene, RecognitionResult } from '@signbridge/shared';
import type { SqliteDb } from './db/types';
import { newId } from './util/id';
import { ensureContext } from './context/contextManager';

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

export function recordRecognition(db: SqliteDb, rec: RecognitionResult): void {
  db.prepare(
    `INSERT INTO recognition_events (id, session_id, mode, source, status, gloss_json, ts)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    newId('r'),
    rec.sessionId,
    rec.recognitionMode,
    rec.source,
    rec.status,
    JSON.stringify(rec.glossSequence),
    rec.timestamp,
  );
}

export function persistTranslation(
  db: SqliteDb,
  sessionId: string,
  direction: 'sign2text' | 'text2sign',
  traceId: string,
  output: unknown,
  needsConfirmation: boolean,
): void {
  db.prepare(
    `INSERT INTO translation_results (id, session_id, direction, trace_id, output_json, needs_confirmation)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    newId('tr'),
    sessionId,
    direction,
    traceId,
    JSON.stringify(output),
    needsConfirmation ? 1 : 0,
  );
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
