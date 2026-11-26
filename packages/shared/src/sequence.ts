/**
 * 时序模板匹配：重采样 + DTW。
 * 放在 shared 里是因为浏览器要用来识别，网关要用来算阈值，逻辑必须只有一份。
 */

/** 把一段不等长的帧序列线性重采样到固定长度 */
export function resampleFrames(frames: number[][], target = 16): number[][] {
  if (frames.length === 0) return [];
  if (frames.length === 1) return new Array(target).fill(frames[0]).map((f) => [...f]);
  if (frames.length === target) return frames.map((f) => [...f]);

  const out: number[][] = [];
  const last = frames.length - 1;
  for (let i = 0; i < target; i += 1) {
    const pos = (i * last) / (target - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(last, lo + 1);
    const t = pos - lo;
    const a = frames[lo];
    const b = frames[hi];
    const v = new Array(a.length);
    for (let d = 0; d < a.length; d += 1) v[d] = a[d] * (1 - t) + b[d] * t;
    out.push(v);
  }
  return out;
}

/** 单帧距离：跳过两边都为 0 的维度（缺失手） */
export function frameDistance(a: number[], b: number[]): number {
  let sum = 0;
  let n = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    if (a[i] === 0 && b[i] === 0) continue;
    const d = a[i] - b[i];
    sum += d * d;
    n += 1;
  }
  return n === 0 ? 0 : Math.sqrt(sum / n);
}

/** 归一化 DTW：除以较长序列长度，结果可解释为"平均每帧距离" */
export function dtwDistance(a: number[][], b: number[][]): number {
  const n = a.length;
  const m = b.length;
  if (n === 0 || m === 0) return Number.POSITIVE_INFINITY;

  let prev = new Array<number>(m + 1).fill(Number.POSITIVE_INFINITY);
  let cur = new Array<number>(m + 1).fill(Number.POSITIVE_INFINITY);
  prev[0] = 0;

  for (let i = 1; i <= n; i += 1) {
    cur[0] = Number.POSITIVE_INFINITY;
    for (let j = 1; j <= m; j += 1) {
      const cost = frameDistance(a[i - 1], b[j - 1]);
      cur[j] = cost + Math.min(prev[j], cur[j - 1], prev[j - 1]);
    }
    const tmp = prev;
    prev = cur;
    cur = tmp;
  }

  return prev[m] / Math.max(n, m);
}

export interface SequenceTemplate {
  gloss: string;
  sequences: number[][][];
}

export interface MatchResult {
  gloss: string;
  distance: number;
  confidence: number;
}

export function matchSequence(
  frames: number[][],
  words: SequenceTemplate[],
  frameCount = 16,
): MatchResult | null {
  if (frames.length === 0) return null;
  const seq = resampleFrames(frames, frameCount);

  let bestWord = '';
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const word of words) {
    for (const template of word.sequences) {
      const d = dtwDistance(seq, template);
      if (d < bestDistance) {
        bestDistance = d;
        bestWord = word.gloss;
      }
    }
  }

  if (!bestWord || !Number.isFinite(bestDistance)) return null;
  return { gloss: bestWord, distance: bestDistance, confidence: 0 };
}

/**
 * 从采集样本里估一个阈值：同类样本两两距离的 90 分位再放宽 50%。
 * 样本不足时给一个保守默认值，宁可拒识也不要乱认。
 */
export function suggestThreshold(words: SequenceTemplate[], frameCount = 16): number {
  const all: number[] = [];

  for (const word of words) {
    const seqs = word.sequences.map((s) => resampleFrames(s, frameCount));
    if (seqs.length < 2) continue;
    const limit = Math.min(seqs.length, 6);
    for (let i = 0; i < limit; i += 1) {
      for (let j = i + 1; j < limit; j += 1) {
        all.push(dtwDistance(seqs[i], seqs[j]));
      }
    }
  }

  if (all.length < 4) return 0.22;
  all.sort((a, b) => a - b);
  const p90 = all[Math.min(all.length - 1, Math.floor(all.length * 0.9))];
  return Math.min(0.42, Math.max(0.12, Number((p90 * 1.5).toFixed(3))));
}
