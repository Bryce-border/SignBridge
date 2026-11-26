import type {
  Candidate,
  Entities,
  EntityKey,
  GlossToken,
  RecognitionStatus,
  Scene,
} from '@signbridge/shared';
import { ENTITY_LABELS, ENTITY_KEYS } from '@signbridge/shared';
import type { KnowledgeHit } from '@signbridge/shared';

export const TAU_CV = 0.62;
export const TAU_GAP = 0.12;
export const TAU_EVIDENCE = 1;

export const WEIGHTS = {
  cv: 0.55,
  context: 0.3,
  evidence: 0.15,
  slotPenalty: 0.25,
};

export interface ScoringInput {
  cvConfidence: number;
  meaning: string;
  contextEntities: Entities;
}

function entityValues(entities: Entities): string[] {
  const out: string[] = [];
  for (const key of ENTITY_KEYS) {
    const v = entities[key];
    if (!v) continue;
    if (Array.isArray(v)) out.push(...v);
    else out.push(v);
  }
  return out.filter(Boolean);
}

export function contextMatch(meaning: string, entities: Entities): number {
  const values = entityValues(entities);
  if (values.length === 0) return 0;
  const hit = values.filter((v) => meaning.includes(v)).length;
  return hit / values.length;
}

export function evidenceWeight(ids: string[], hits: KnowledgeHit[]): number {
  if (ids.length === 0) return 0;
  let sum = 0;
  for (const id of ids) {
    const hit = hits.find((h) => h.id === id);
    if (!hit) continue;
    sum += hit.verified ? 1 : 0.8;
  }
  return sum / ids.length;
}

export interface ScoredCandidate extends Candidate {
  contextMatchValue: number;
  evidenceValue: number;
}

export function scoreCandidates(
  drafts: Array<{ meaning: string; evidenceIds: string[] }>,
  cvConfidence: number,
  entities: Entities,
  hits: KnowledgeHit[],
  slotPenalty: number,
): ScoredCandidate[] {
  return drafts
    .map((d) => {
      const ctx = contextMatch(d.meaning, entities);
      const ev = evidenceWeight(d.evidenceIds, hits);
      const raw =
        WEIGHTS.cv * cvConfidence +
        WEIGHTS.context * ctx +
        WEIGHTS.evidence * ev -
        WEIGHTS.slotPenalty * slotPenalty;
      return {
        meaning: d.meaning,
        score: Math.max(0, Math.min(1, Number(raw.toFixed(3)))),
        evidenceIds: d.evidenceIds.filter((id) => hits.some((h) => h.id === id)),
        contextMatchValue: Number(ctx.toFixed(3)),
        evidenceValue: Number(ev.toFixed(3)),
      };
    })
    .sort((a, b) => b.score - a.score);
}

export interface AmbiguityInput {
  recognitionStatus: RecognitionStatus;
  cvConfidence: number;
  candidates: ScoredCandidate[];
  missingSlots: EntityKey[];
  evidenceCount: number;
  scene: Scene;
}

export interface AmbiguityDecision {
  needsConfirmation: boolean;
  reasons: string[];
  question?: string;
}

/** 需要场景事实支撑的问句。这类表达没有知识命中时不能硬答。 */
const SCENE_FACT_PATTERN = /(在哪里|在哪|几点|多少钱|怎么走|怎么去|什么时候|多久|哪个科)/;

/**
 * 歧义判定完全确定性，不使用 LLM 自报的 confidence。
 * 条件任一命中就必须确认，不允许"强行给出确定译文"。
 */
export function decideAmbiguity(input: AmbiguityInput): AmbiguityDecision {
  const reasons: string[] = [];
  const top = input.candidates[0];
  const second = input.candidates[1];

  if (input.recognitionStatus !== 'success') reasons.push('识别状态不是 success');
  if (input.cvConfidence < TAU_CV) reasons.push(`置信度 ${input.cvConfidence.toFixed(2)} 低于 ${TAU_CV}`);
  if (top && second && top.score - second.score < TAU_GAP) reasons.push('前两个候选分数过于接近');
  if (input.missingSlots.length > 0) reasons.push(`缺少关键信息：${input.missingSlots.join('、')}`);
  if (
    input.evidenceCount < TAU_EVIDENCE &&
    top &&
    SCENE_FACT_PATTERN.test(top.meaning)
  ) {
    reasons.push('这是需要场景事实的问题，但没有命中任何知识');
  }

  const needsConfirmation = reasons.length > 0;
  const clean = (s: string) => s.replace(/[。．.！!？?，,；;：:\s]+$/g, '');
  let question: string | undefined;
  if (needsConfirmation && top) {
    if (second) {
      question = `你是指「${clean(top.meaning)}」，还是「${clean(second.meaning)}」？`;
    } else if (input.missingSlots.length > 0) {
      const labels = input.missingSlots.map((k) => ENTITY_LABELS[k]).join('、');
      question = `我理解你想表达「${clean(top.meaning)}」，但还缺少${labels}。能补充一下吗？`;
    } else {
      question = `我理解你想表达「${clean(top.meaning)}」，对吗？`;
    }
  }

  return { needsConfirmation, reasons, question };
}

/** 上下文里已经有值的槽位，不应再算作"缺失" */
export function filterCoveredSlots(missing: EntityKey[], entities: Entities): EntityKey[] {
  return missing.filter((key) => {
    const v = entities[key];
    if (v === null || v === undefined) return true;
    if (Array.isArray(v)) return v.length === 0;
    return String(v).trim().length === 0;
  });
}

export function averageConfidence(tokens: GlossToken[]): number {
  const withConf = tokens.filter((t) => typeof t.confidence === 'number');
  if (withConf.length === 0) return 0.5;
  return withConf.reduce((s, t) => s + (t.confidence as number), 0) / withConf.length;
}

/** 语气词、客套词、人称。去掉之后内容相同，就只是"说法不同"，不该算两个候选 */
const MODAL_CHARS =
  /[请帮我你您麻烦想要能可以得该需准备打算计划马上待会给一下的了呢吗啊吧，。！？、,.!?~\s]/g;

export function coreOf(meaning: string): string {
  return meaning.replace(MODAL_CHARS, '');
}

/**
 * 合并"同一意思的不同说法"。
 * 例如「我想挂内科的号」和「请帮我挂内科的号」去掉语气词后完全相同，只保留第一条。
 * 这样确认只发生在语义真的有分歧时，而不是模型换了个措辞。
 */
export function dedupeByMeaning<T extends { meaning: string }>(drafts: T[]): T[] {
  const out: T[] = [];
  const seen = new Set<string>();
  for (const d of drafts) {
    const core = coreOf(d.meaning);
    if (!core) continue;
    if (seen.has(core)) continue;
    seen.add(core);
    out.push(d);
  }
  return out;
}
