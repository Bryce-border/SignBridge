import type { ConversationTurn } from '@signbridge/shared';

export interface ConversationRow {
  id: string;
  session_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  trace_id: string | null;
  created_at: string;
}

export function appendTurn(
  db: any,
  sessionId: string,
  role: 'user' | 'assistant' | 'system',
  content: string,
  traceId?: string,
  meta?: unknown,
): void {
  const id = `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  db.prepare(
    `INSERT INTO conversations (id, session_id, role, content, meta_json, trace_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now'))`,
  ).run(id, sessionId, role, content, meta ? JSON.stringify(meta) : null, traceId ?? null);
}

/** 最近 N 轮，按时间正序返回，便于直接拼进 prompt */
export function recentTurns(db: any, sessionId: string, limit = 8): ConversationTurn[] {
  const rows = db
    .prepare(
      `SELECT role, content, trace_id, created_at FROM conversations
        WHERE session_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`,
    )
    .all(sessionId, limit) as ConversationRow[];
  return rows
    .slice()
    .reverse()
    .map((r) => ({
      role: r.role,
      content: r.content,
      createdAt: r.created_at,
      traceId: r.trace_id,
    }));
}

export function countTurns(db: any, sessionId: string): number {
  const r = db
    .prepare('SELECT COUNT(*) AS n FROM conversations WHERE session_id = ?')
    .get(sessionId) as { n: number };
  return r?.n ?? 0;
}

/* ------------------------------------------------------------------ *
 * Memory：默认不保存。只有显式同意（consented=1）的条目才参与检索，
 * 这是"用户拒绝保存记忆"用例的实现基础。
 * ------------------------------------------------------------------ */

export interface MemoryRow {
  id: string;
  session_id: string;
  memory_type: string;
  content: string;
  importance: number;
  consented: number;
}

export function saveMemory(
  db: any,
  sessionId: string,
  type: string,
  content: string,
  consented: boolean,
  importance = 0.5,
): void {
  const id = `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  db.prepare(
    `INSERT INTO memories (id, session_id, memory_type, content, importance, consented, created_at)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now'))`,
  ).run(id, sessionId, type, content, importance, consented ? 1 : 0);
}

export function retrieveMemories(db: any, sessionId: string, limit = 3): MemoryRow[] {
  return db
    .prepare(
      `SELECT * FROM memories WHERE session_id = ? AND consented = 1
        ORDER BY importance DESC, created_at DESC LIMIT ?`,
    )
    .all(sessionId, limit) as MemoryRow[];
}
