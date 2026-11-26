import type { SqliteDb } from './types';

export type { SqliteDb };

let cached: SqliteDb | null = null;

/**
 * 打开 SQLite。
 * 优先 better-sqlite3（有预编译包）；若不可用则回退 Node 22 内置 node:sqlite。
 * 两者 API 足够接近，用同一层薄封装抹平差异。
 */
export async function openDatabase(path: string): Promise<SqliteDb> {
  if (cached) return cached;

  try {
    const mod: any = await import('better-sqlite3');
    const Database = mod.default ?? mod;
    const db = new Database(path);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    cached = db as SqliteDb;
    return cached;
  } catch (err) {
    try {
      const mod: any = await import('node:sqlite');
      const db = new mod.DatabaseSync(path);
      db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
      cached = {
        exec: (sql: string) => db.exec(sql),
        prepare: (sql: string) => db.prepare(sql),
        close: () => db.close(),
      };
      return cached;
    } catch (err2) {
      throw new Error(
        `无法打开数据库：better-sqlite3 与 node:sqlite 均不可用。${(err as Error).message}`,
      );
    }
  }
}

export function setDatabase(db: SqliteDb): void {
  cached = db;
}

export function getDatabase(): SqliteDb {
  if (!cached) throw new Error('数据库尚未初始化');
  return cached;
}
