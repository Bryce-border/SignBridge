import type { SqliteDb } from './types';
import type { DataBundle } from '../data/loadData';

/** 静态数据（词表 / 知识 / 素材）全量覆盖写入。JSON 是权威来源，库是索引。 */
export function seedDatabase(db: SqliteDb, data: DataBundle): void {
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM sign_gloss');
    const insGloss = db.prepare(
      `INSERT INTO sign_gloss
        (id, gloss, scenes_json, meaning, usage_context, channel, asset_id, source, verified, reviewer, slots_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const g of data.glosses) {
      insGloss.run(
        `g_${g.pinyin || g.gloss}`,
        g.gloss,
        JSON.stringify(g.scenes),
        g.meaning,
        g.usageContext,
        g.channel,
        g.assetId,
        g.source,
        g.verified ? 1 : 0,
        g.reviewer,
        JSON.stringify(g.slots ?? {}),
      );
    }

    db.exec('DELETE FROM scene_knowledge');
    const insKb = db.prepare(
      `INSERT INTO scene_knowledge (id, scene, topic, title, body, tags_json, source, verified)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const k of data.knowledge) {
      insKb.run(
        k.id,
        k.scene,
        k.topic,
        k.title,
        k.body,
        JSON.stringify(k.tags),
        k.source,
        k.verified ? 1 : 0,
      );
    }

    db.exec('DELETE FROM sign_assets');
    const insAsset = db.prepare(
      `INSERT INTO sign_assets (id, gloss, media_type, path, source, verified, reviewer, license)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const a of data.assets) {
      insAsset.run(
        a.id,
        a.gloss,
        a.mediaType,
        a.path,
        a.source,
        a.verified ? 1 : 0,
        a.reviewer,
        a.license,
      );
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
