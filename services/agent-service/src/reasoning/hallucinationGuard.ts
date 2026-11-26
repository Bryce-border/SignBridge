import type { Entities } from '@signbridge/shared';
import { ENTITY_KEYS } from '@signbridge/shared';
import type { GlossRecord } from '../data/loadData';

export interface HallucinationResult {
  suspected: boolean;
  terms: string[];
}

/**
 * 只对"编错事实会造成实际后果"的实体做检查：科室、地点、人物、症状。
 * 时间词与课程词在中文里常作为短语的一部分出现（如"几点上课"），
 * 纳入检查只会产生大量误报，反而让系统到处追问。
 */
const GUARD_KEYS = new Set(['department', 'place', 'person', 'symptom']);

/**
 * 幻觉闸门：不依赖模型自省，做输入侧比对。
 * 允许出现的实体值 = 上下文已有的 + 本轮 Gloss 自带的 + 本轮 Gloss 释义里本来就含有的。
 * 除此之外词表里任何科室/地点/人物/症状值出现在译文中，都记为可疑。
 */
export function detectUnsupportedEntities(
  reply: string | null,
  contextEntities: Entities,
  inputGlosses: GlossRecord[],
  allGlosses: GlossRecord[],
): HallucinationResult {
  if (!reply) return { suspected: false, terms: [] };

  const allowed = new Set<string>();
  for (const key of ENTITY_KEYS) {
    const v = contextEntities[key];
    if (!v) continue;
    if (Array.isArray(v)) v.forEach((x) => allowed.add(x));
    else allowed.add(v);
  }
  for (const g of inputGlosses) {
    for (const value of Object.values(g.slots ?? {})) allowed.add(value);
  }

  const suspicious: string[] = [];
  for (const g of allGlosses) {
    for (const [key, value] of Object.entries(g.slots ?? {})) {
      if (!value || !GUARD_KEYS.has(key)) continue;
      if (allowed.has(value)) continue;
      // 本轮输入词自己的释义里就写着这个词，说明它来自输入，不是模型补的
      if (inputGlosses.some((ig) => ig.meaning.includes(value) || ig.gloss.includes(value))) continue;
      if (reply.includes(value)) suspicious.push(value);
    }
  }

  const unique = Array.from(new Set(suspicious));
  return { suspected: unique.length > 0, terms: unique };
}
