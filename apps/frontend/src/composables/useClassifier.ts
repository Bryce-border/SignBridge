import { ref } from 'vue';
import { dtwDistance, resampleFrames } from '@signbridge/shared';
import { meanVector, trimStaticEdges } from '@/vision/normalize';
import { detectHandShape } from '@/vision/staticRules';
import { DEMO_MAPPING, MAPPING_NOTE } from '@/vision/handshapeMap';

export interface TemplateWord {
  gloss: string;
  signerId?: string;
  count: number;
  sequences: number[][][];
}

export interface TemplateFile {
  version: string;
  createdAt: string;
  frameCount: number;
  featureSize?: number;
  distanceThreshold: number;
  source?: string;
  words: TemplateWord[];
}

export interface Alternative {
  gloss: string;
  distance: number;
}

export interface Classification {
  gloss: string;
  confidence: number;
  channel: 'template' | 'rules';
  note: string;
  distance?: number;
  /** 该词模板的类内离散度，越大说明录得越不一致 */
  spread?: number;
  /** 该词自己的接受门限 */
  limit?: number;
  /** 前两名过于接近时为 true，调用方应降级为"待确认" */
  ambiguous?: boolean;
  alternatives?: Alternative[];
}

/** 每词清理离群样本后的画像 */
export interface WordProfile {
  gloss: string;
  sequences: number[][][];
  /** 清理前段数 */
  rawCount: number;
  /** 类内距离中位数：同词两段之间差多少 */
  spread: number;
  quality: 'good' | 'fair' | 'poor' | 'single';
}

/** 拒识原因：给 UI 用，避免"没反应" */
export interface RejectInfo {
  reason: 'far' | 'no-template';
  closest?: { gloss: string; distance: number; limit: number };
}

/** 模板是页面级共享状态：采集页写完、沟通页要立刻用上 */
const templateFile = ref<TemplateFile | null>(null);
const loaded = ref(false);
const source = ref<'template' | 'rules'>('rules');
const profiles = ref<WordProfile[]>([]);
const lastReject = ref<RejectInfo | null>(null);

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/**
 * 剔除同词里的离群样本。
 *
 * 为什么必须做：录 20 次总有几次手没抬起来、或者中途换了个姿势。
 * 这些离群模板会把这个词的"势力范围"撑得很大——实测「你好」类内中位 0.598，
 * 比它到「你们好」的最近距离 0.274 还大，于是什么都能被认成「你好」。
 */
function pruneOutliers(seqs: number[][][], ratio = 0.2): number[][][] {
  if (seqs.length < 5) return seqs;

  const scored = seqs.map((seq, i) => {
    let sum = 0;
    let n = 0;
    for (let j = 0; j < seqs.length; j += 1) {
      if (j === i) continue;
      sum += dtwDistance(seq, seqs[j]);
      n += 1;
    }
    return { seq, score: n > 0 ? sum / n : 0 };
  });

  scored.sort((a, b) => a.score - b.score);
  const keep = Math.max(3, Math.round(scored.length * (1 - ratio)));
  return scored.slice(0, keep).map((x) => x.seq);
}

/**
 * 到某个词的距离：取最近的 k 条模板求平均。
 *
 * 为什么不是最近的那一条：单条模板只要有一次录歪了就会变成"万能磁铁"。
 * k 近邻平均能压住单个离群模板，同时不像"全模板平均"那样把差异抹平。
 */
function knnMean(seq: number[][], templates: number[][][], k = 3): number {
  const ds = templates.map((t) => dtwDistance(seq, t)).sort((a, b) => a - b);
  const n = Math.min(k, ds.length);
  if (n === 0) return Number.POSITIVE_INFINITY;
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += ds[i];
  return sum / n;
}

function buildProfiles(file: TemplateFile): WordProfile[] {
  const out: WordProfile[] = [];

  for (const word of file.words) {
    if (!word.sequences?.length) continue;
    const cleaned = pruneOutliers(word.sequences);

    const pairs: number[] = [];
    for (let i = 0; i < cleaned.length; i += 1) {
      for (let j = i + 1; j < cleaned.length; j += 1) {
        pairs.push(dtwDistance(cleaned[i], cleaned[j]));
      }
    }

    // 只有一段时无从估计，给一个保守值，让门限不会太松
    const spread = pairs.length >= 2 ? median(pairs) : 0.3;
    const quality: WordProfile['quality'] =
      cleaned.length < 2 ? 'single' : spread <= 0.22 ? 'good' : spread <= 0.35 ? 'fair' : 'poor';

    out.push({
      gloss: word.gloss,
      sequences: cleaned,
      rawCount: word.sequences.length,
      spread: Number(spread.toFixed(4)),
      quality,
    });
  }

  return out;
}

export function useClassifier() {
  async function loadTemplates() {
    try {
      const res = await fetch('/templates.json', { cache: 'no-store' });
      if (!res.ok) throw new Error('no templates');
      const json = (await res.json()) as TemplateFile;
      templateFile.value = Array.isArray(json.words) && json.words.length > 0 ? json : null;
    } catch {
      templateFile.value = null;
    } finally {
      profiles.value = templateFile.value ? buildProfiles(templateFile.value) : [];
      source.value = profiles.value.length ? 'template' : 'rules';
      loaded.value = true;
    }
  }

  function classify(buffer: number[][]): Classification | null {
    lastReject.value = null;
    if (buffer.length === 0) return null;
    const file = templateFile.value;

    // 有自采样本时，模板匹配是唯一权威通道。
    // 距离超门限就明确拒识，绝不退回手形规则——否则问候词会被认成"医院"。
    if (file && profiles.value.length > 0) {
      const frameCount = file.frameCount ?? 16;
      const seq = resampleFrames(trimStaticEdges(buffer), frameCount);

      const ranked = profiles.value
        .map((p) => ({
          gloss: p.gloss,
          distance: knnMean(seq, p.sequences),
          spread: p.spread,
        }))
        .filter((r) => Number.isFinite(r.distance))
        .sort((a, b) => a.distance - b.distance);

      const top = ranked[0];
      if (!top) return null;

      // 门限按这个词自己有多散来定：录得一致的词要求更严，
      // 但设绝对上限，避免"散类"变成什么都吃的大网。
      const limit = clamp(top.spread * 1.2, 0.16, 0.42);

      if (top.distance > limit) {
        lastReject.value = {
          reason: 'far',
          closest: {
            gloss: top.gloss,
            distance: Number(top.distance.toFixed(3)),
            limit: Number(limit.toFixed(3)),
          },
        };
        return null;
      }

      const second = ranked[1];
      const ambiguous = Boolean(second) && second.distance - top.distance < top.distance * 0.15 + 0.008;

      // 距离越接近门限掉得越快：0.4×门限 ≈ 86%，0.8× ≈ 60%
      const r = Math.min(1, top.distance / limit);
      const confidence = clamp(0.95 - 0.55 * r * r, 0.2, 0.95);

      return {
        gloss: top.gloss,
        confidence: Number(confidence.toFixed(3)),
        channel: 'template',
        note: ambiguous ? `模板匹配 · 与「${second?.gloss}」分不开` : '模板匹配 · 自采样本',
        distance: Number(top.distance.toFixed(3)),
        spread: top.spread,
        limit: Number(limit.toFixed(3)),
        ambiguous,
        alternatives: ranked.slice(1, 3).map((r) => ({
          gloss: r.gloss,
          distance: Number(r.distance.toFixed(3)),
        })),
      };
    }

    const shape = detectHandShape(buffer[buffer.length - 1]);
    const mapping = DEMO_MAPPING[shape.archetype];
    if (!mapping.gloss || shape.confidence < 0.5) return null;

    const confidence = Number(Math.min(shape.confidence, mapping.ceiling).toFixed(3));
    return {
      gloss: mapping.gloss,
      confidence,
      channel: 'rules',
      note: MAPPING_NOTE,
    };
  }

  /** 供采集页展示：有没有样本、覆盖多少词 */
  function stats() {
    const file = templateFile.value;
    if (!file) return { words: 0, sequences: 0, threshold: 0 };
    return {
      words: file.words.length,
      sequences: file.words.reduce((s, w) => s + w.sequences.length, 0),
      threshold: file.distanceThreshold,
    };
  }

  return {
    templateFile,
    profiles,
    lastReject,
    loaded,
    source,
    loadTemplates,
    classify,
    stats,
    meanVector,
  };
}
