import type { SqliteDb } from './types';

export const SCHEMA_VERSION = 2;

const DDL = `
CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  client_id  TEXT,
  scene      TEXT NOT NULL DEFAULT 'hospital',
  status     TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS conversations (
  id         TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('user','assistant','system')),
  content    TEXT NOT NULL,
  meta_json  TEXT,
  trace_id   TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_conv_session ON conversations(session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_session_client ON sessions(client_id);

CREATE TABLE IF NOT EXISTS execution_events (
  id INTEGER PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  trace_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('step','call','dictionary')),
  payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_execution_trace ON execution_events(session_id, trace_id);
CREATE TABLE IF NOT EXISTS vision_turns (
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  vision_group TEXT NOT NULL,
  trace_id TEXT NOT NULL,
  PRIMARY KEY(session_id, vision_group),
  UNIQUE(session_id, trace_id)
);

CREATE TABLE IF NOT EXISTS session_context (
  session_id    TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  scene         TEXT NOT NULL DEFAULT 'hospital',
  topic         TEXT,
  intent        TEXT,
  entities_json TEXT NOT NULL DEFAULT '{}',
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS memories (
  id          TEXT PRIMARY KEY,
  session_id  TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  memory_type TEXT NOT NULL,
  content     TEXT NOT NULL,
  importance  REAL NOT NULL DEFAULT 0.5,
  consented   INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_mem_session ON memories(session_id, consented);

CREATE TABLE IF NOT EXISTS recognition_events (
  id         TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  mode       TEXT NOT NULL,
  source     TEXT NOT NULL,
  status     TEXT NOT NULL,
  gloss_json TEXT NOT NULL,
  ts         INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS translation_results (
  id                 TEXT PRIMARY KEY,
  session_id         TEXT NOT NULL,
  direction          TEXT NOT NULL CHECK (direction IN ('sign2text','text2sign')),
  trace_id           TEXT NOT NULL,
  output_json        TEXT NOT NULL,
  needs_confirmation INTEGER NOT NULL DEFAULT 0,
  created_at         TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sign_gloss (
  id            TEXT PRIMARY KEY,
  gloss         TEXT NOT NULL,
  scenes_json   TEXT NOT NULL,
  meaning       TEXT NOT NULL,
  usage_context TEXT,
  channel       TEXT NOT NULL,
  asset_id      TEXT,
  source        TEXT NOT NULL,
  verified      INTEGER NOT NULL DEFAULT 0,
  reviewer      TEXT,
  slots_json    TEXT NOT NULL DEFAULT '{}'
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_gloss_unique ON sign_gloss(gloss);
CREATE INDEX IF NOT EXISTS idx_translation_session ON translation_results(session_id);

CREATE TABLE IF NOT EXISTS scene_knowledge (
  id        TEXT PRIMARY KEY,
  scene     TEXT NOT NULL,
  topic     TEXT NOT NULL,
  title     TEXT NOT NULL,
  body      TEXT NOT NULL,
  tags_json TEXT NOT NULL,
  source    TEXT NOT NULL,
  verified  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_kb_scene ON scene_knowledge(scene, topic);

CREATE TABLE IF NOT EXISTS sign_assets (
  id         TEXT PRIMARY KEY,
  gloss      TEXT NOT NULL,
  media_type TEXT NOT NULL,
  path       TEXT NOT NULL,
  source     TEXT NOT NULL,
  verified   INTEGER NOT NULL DEFAULT 0,
  reviewer   TEXT,
  license    TEXT
);
`;

export function migrate(db: SqliteDb): void {
  db.exec(DDL);
  const row = db.prepare('PRAGMA user_version').get() as { user_version?: number } | undefined;
  const current = row?.user_version ?? 0;
  if (current < SCHEMA_VERSION) {
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  }
}

export function integrityCheck(db: SqliteDb): boolean {
  try {
    const r = db.prepare('PRAGMA integrity_check').get() as Record<string, unknown> | undefined;
    return Object.values(r ?? {})[0] === 'ok';
  } catch {
    return false;
  }
}
