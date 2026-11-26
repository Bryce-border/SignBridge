import type { KnowledgeHit, Scene } from '@signbridge/shared';

interface KbRow {
  id: string;
  scene: string;
  topic: string;
  title: string;
  body: string;
  tags_json: string;
  source: string;
  verified: number;
}

/**
 * 场景知识检索：tags 交集 + LIKE 兜底。
 * 之所以不用 FTS5：unicode61 不切中文，trigram 要求查询串 >= 3 字，
 * 而我们的核心词是"医院""内科"这类 2 字词，MATCH 直接失效。
 * 知识库 < 200 条时全表打分是微秒级，够用。
 */
export function retrieveKnowledge(
  db: any,
  scene: Scene,
  glosses: string[],
  topic: string | null,
  topK = 5,
): KnowledgeHit[] {
  const rows: KbRow[] = scene === 'general'
    ? db.prepare('SELECT * FROM scene_knowledge').all()
    : db.prepare('SELECT * FROM scene_knowledge WHERE scene = ?').all(scene);
  const scored: KnowledgeHit[] = [];

  for (const row of rows) {
    let tags: string[] = [];
    try {
      tags = JSON.parse(row.tags_json || '[]');
    } catch {
      tags = [];
    }

    let score = 0;
    for (const g of glosses) {
      if (tags.includes(g)) score += 3;
      if (row.title.includes(g)) score += 2;
      if (row.body.includes(g)) score += 1;
    }
    if (topic && row.topic === topic) score += 2;
    if (score <= 0) continue;
    if (row.verified) score += 0.5;
    scored.push({
      id: row.id,
      scene: row.scene as Scene,
      topic: row.topic,
      title: row.title,
      body: row.body,
      tags,
      source: row.source,
      verified: row.verified === 1,
      score,
    });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}
