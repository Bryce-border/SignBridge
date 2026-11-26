import { dtwDistance, suggestThreshold } from '@signbridge/shared';

/**
 * 留一验证：判断一批自采样本到底能不能把词分开。
 *
 * 为什么需要它：录样本最贵的不是时间，是"录完了却不知道有没有用"。
 * 把每一段依次抽出来当作"一次全新的录制"，用剩下的段当模板去认它，
 * 得到的准确率是保存前唯一能拿到的、不掺主观判断的可分性证据。
 *
 * 注意这不是泛化能力：留一仍然来自同一个人、同一台设备、同一天。
 * 它只能回答"这批数据内部是否一致"，不能回答"换个人还认不认"。
 */

export interface SelfTestSample {
  gloss: string;
  sequence: number[][];
}

export interface WordScore {
  gloss: string;
  /** 参与验证的段数 */
  count: number;
  correct: number;
  /** 最近邻距离超过阈值，系统会明确说"不认识" */
  rejected: number;
}

export interface SelfTestResult {
  total: number;
  correct: number;
  rejected: number;
  /** 正确数 / 总数；拒识计为不正确 */
  accuracy: number;
  threshold: number;
  words: WordScore[];
  /** 最常被认错的组合，最多 3 条 */
  weakest: Array<{ pair: string; count: number }>;
  /** 样本数不足、未参与验证的词 */
  excluded: string[];
  verdict: 'good' | 'weak' | 'poor';
  /** 每词最多用了多少段（抽样后） */
  capped: boolean;
}

export type SelfTestOutcome =
  | { ok: false; reason: string; excluded: string[] }
  | { ok: true; result: SelfTestResult };

export interface SelfTestOptions {
  frameCount?: number;
  /** 少于这个段数的词不参与，留一没有意义 */
  minPerWord?: number;
  /** 每词最多用多少段：两两 DTW 是平方级，超过 10 段收益很小 */
  maxPerWord?: number;
}

const MIN_PER_WORD = 4;
const MAX_PER_WORD = 10;

export function runLeaveOneOut(
  pool: SelfTestSample[],
  options: SelfTestOptions = {},
): SelfTestOutcome {
  const minPerWord = options.minPerWord ?? MIN_PER_WORD;
  const maxPerWord = options.maxPerWord ?? MAX_PER_WORD;
  const frameCount = options.frameCount ?? 16;

  const grouped = new Map<string, number[][][]>();
  for (const sample of pool) {
    if (!sample.sequence || sample.sequence.length === 0) continue;
    const list = grouped.get(sample.gloss) ?? [];
    list.push(sample.sequence);
    grouped.set(sample.gloss, list);
  }

  const excluded = [...grouped.entries()]
    .filter(([, list]) => list.length < minPerWord)
    .map(([gloss]) => gloss);

  // 均匀抽样，保留首尾，避免只取到某一段时间的动作
  const capped: Array<[string, number[][][]]> = [];
  let sampled = false;
  for (const [gloss, list] of grouped) {
    if (list.length < minPerWord) continue;
    if (list.length <= maxPerWord) {
      capped.push([gloss, list]);
      continue;
    }
    sampled = true;
    const step = (list.length - 1) / (maxPerWord - 1);
    capped.push([
      gloss,
      Array.from({ length: maxPerWord }, (_, i) => list[Math.round(i * step)]),
    ]);
  }

  if (capped.length < 2) {
    return {
      ok: false,
      reason: `至少要有 2 个词、每个词 ${minPerWord} 段以上才能验证`,
      excluded,
    };
  }

  const threshold = suggestThreshold(
    capped.map(([gloss, sequences]) => ({ gloss, sequences })),
    frameCount,
  );

  const words: WordScore[] = capped.map(([gloss, list]) => ({
    gloss,
    count: list.length,
    correct: 0,
    rejected: 0,
  }));
  const byGloss = new Map(words.map((w) => [w.gloss, w]));
  const confusions = new Map<string, number>();

  let total = 0;
  let correct = 0;
  let rejected = 0;

  for (const [word, list] of capped) {
    for (let i = 0; i < list.length; i += 1) {
      let bestWord = '';
      let best = Number.POSITIVE_INFINITY;

      for (const [other, otherList] of capped) {
        for (let j = 0; j < otherList.length; j += 1) {
          if (other === word && j === i) continue; // 留一：不许拿自己当模板
          const d = dtwDistance(list[i], otherList[j]);
          if (d < best) {
            best = d;
            bestWord = other;
          }
        }
      }

      total += 1;
      const stat = byGloss.get(word);
      if (!stat) continue;

      if (best > threshold) {
        rejected += 1;
        stat.rejected += 1;
      } else if (bestWord === word) {
        correct += 1;
        stat.correct += 1;
      } else {
        const key = `${word} → ${bestWord}`;
        confusions.set(key, (confusions.get(key) ?? 0) + 1);
      }
    }
  }

  const accuracy = total > 0 ? correct / total : 0;
  const rejectRate = total > 0 ? rejected / total : 0;

  return {
    ok: true,
    result: {
      total,
      correct,
      rejected,
      accuracy,
      threshold,
      words: words.sort((a, b) => a.correct / a.count - b.correct / b.count),
      weakest: [...confusions.entries()]
        .map(([pair, count]) => ({ pair, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 3),
      excluded,
      verdict: accuracy >= 0.85 && rejectRate <= 0.15 ? 'good' : accuracy >= 0.6 ? 'weak' : 'poor',
      capped: sampled,
    },
  };
}

export const VERDICT_TEXT: Record<SelfTestResult['verdict'], string> = {
  good: '这批样本能分开。可以保存，然后回沟通页试实时识别。',
  weak: '能分开，但不稳。把最容易混的那两个词各补 5 次再测一次，别急着加新词。',
  poor: '分不开。先砍到差异最大的 2 个词重录；如果还是分不开，说明现在的特征不够，要加位置/朝向，而不是继续堆样本。',
};
