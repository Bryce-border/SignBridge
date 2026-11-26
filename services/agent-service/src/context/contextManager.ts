import type { SessionContextState, Scene, Entities } from '@signbridge/shared';

export interface ContextRow {
  session_id: string;
  scene: string;
  topic: string | null;
  intent: string | null;
  entities_json: string;
  updated_at: string;
}

export function readContext(db: any, sessionId: string, scene: Scene): SessionContextState {
  const row = db.prepare('SELECT * FROM session_context WHERE session_id = ?').get(sessionId) as
    | ContextRow
    | undefined;
  if (!row) {
    return {
      sessionId,
      scene,
      topic: null,
      intent: null,
      entities: {},
      updatedAt: new Date().toISOString(),
    };
  }
  let entities: Entities = {};
  try {
    entities = JSON.parse(row.entities_json || '{}');
  } catch {
    entities = {};
  }
  return {
    sessionId,
    scene: (row.scene as Scene) ?? scene,
    topic: row.topic,
    intent: row.intent,
    entities,
    updatedAt: row.updated_at,
  };
}

export function ensureContext(db: any, sessionId: string, scene: Scene): void {
  const exists = db
    .prepare('SELECT session_id FROM session_context WHERE session_id = ?')
    .get(sessionId);
  if (!exists) {
    db.prepare(
      `INSERT INTO session_context (session_id, scene, topic, intent, entities_json, updated_at)
       VALUES (?, ?, NULL, NULL, '{}', datetime('now'))`,
    ).run(sessionId, scene);
  }
}

function mergeEntities(base: Entities, delta: Entities): Entities {
  const out: Entities = { ...base };
  for (const [key, value] of Object.entries(delta ?? {})) {
    if (value === null || value === undefined || value === '') continue;
    if (Array.isArray(value) && value.length === 0) continue;
    out[key as keyof Entities] = value;
  }
  return out;
}

export interface ContextDelta {
  topic?: string | null;
  intent?: string | null;
  entities?: Entities;
}

/** 写回上下文。只做"补全"，不删除已有实体，避免一轮对话把上下文清空。 */
export function applyContextDelta(
  db: any,
  sessionId: string,
  delta: ContextDelta,
  scene: Scene,
): SessionContextState {
  const current = readContext(db, sessionId, scene);
  const entities = mergeEntities(current.entities, delta.entities ?? {});
  const topic = delta.topic ?? current.topic;
  const intent = delta.intent ?? current.intent;

  db.prepare(
    `UPDATE session_context
       SET scene = ?, topic = ?, intent = ?, entities_json = ?, updated_at = datetime('now')
     WHERE session_id = ?`,
  ).run(scene, topic, intent, JSON.stringify(entities), sessionId);

  return {
    ...current,
    scene,
    topic,
    intent,
    entities,
    updatedAt: new Date().toISOString(),
  };
}

export function resetContext(db: any, sessionId: string, scene: Scene): void {
  db.prepare(
    `UPDATE session_context
       SET scene = ?, topic = NULL, intent = NULL, entities_json = '{}', updated_at = datetime('now')
     WHERE session_id = ?`,
  ).run(scene, sessionId);
}

export function switchScene(db: any, sessionId: string, scene: Scene): void {
  db.prepare(`UPDATE sessions SET scene = ?, updated_at = datetime('now') WHERE id = ?`).run(
    scene,
    sessionId,
  );
  // 主题与实体是场景相关的，切场景必须清空，否则会串用上一个场景的上下文
  resetContext(db, sessionId, scene);
}
