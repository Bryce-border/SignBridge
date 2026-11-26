import { frameDistance } from '@signbridge/shared';
import {
  BODY_FLAG,
  MIN_PALM_SCALE,
  HAND_FEATURES,
  MIDDLE_MCP,
  FRAME_SIZE,
  POSITION_OFFSET,
  PRESENCE_OFFSET,
  WRIST,
} from './constants';
import { bodyRelativePosition, FALLBACK_BODY } from './body';
import type { BodyFrame } from './body';

export interface Landmark {
  x: number;
  y: number;
  z?: number;
}

/**
 * 单手归一化：以手腕为原点、以掌长为尺度、按手掌朝向旋转。
 * 不做这一步，换个人站在不同位置、离摄像头远近不同就会全部失效。
 */
export function normalizeHand(points: Landmark[]): number[] {
  const wrist = points[WRIST];
  const middle = points[MIDDLE_MCP];

  // 掌长过小（手太远/检测不稳）时不能直接除：抖动会被放大到几十倍
  const rawScale = Math.hypot(middle.x - wrist.x, middle.y - wrist.y);
  const scale = Math.max(rawScale, MIN_PALM_SCALE);
  const angle = Math.atan2(middle.y - wrist.y, middle.x - wrist.x);
  const cos = Math.cos(-angle);
  const sin = Math.sin(-angle);

  const out: number[] = [];
  for (const p of points) {
    const dx = (p.x - wrist.x) / scale;
    const dy = (p.y - wrist.y) / scale;
    out.push(dx * cos - dy * sin, dx * sin + dy * cos);
  }
  return out;
}

export interface HandInput {
  points: Landmark[];
  score: number;
  handedness: string;
}

/**
 * 把两手合成一帧特征：主力手在前，缺失手补 0。
 * 补 presence 位是为了让分类器能区分"只有一只手"和"手形像一只手"。
 */
export function buildFrame(
  slots: Array<HandInput | null>,
  body: BodyFrame = FALLBACK_BODY,
): number[] {
  const frame = new Array<number>(FRAME_SIZE).fill(0);
  frame[BODY_FLAG] = body.ok ? 1 : 0;

  for (let idx = 0; idx < 2; idx += 1) {
    const hand = slots[idx];
    if (!hand) continue;

    const vec = normalizeHand(hand.points);
    for (let i = 0; i < HAND_FEATURES; i += 1) {
      frame[idx * HAND_FEATURES + i] = vec[i] ?? 0;
    }
    frame[PRESENCE_OFFSET + idx] = 1;

    // 手腕位置：有肩部参照就换算到人体坐标系，没有就用画面坐标兜底。
    // 归一化把手腕平移到了原点，位置信息原本是丢的，而"手在胸前还是头侧"
    // 正是很多词的关键差别。
    const wrist = hand.points[WRIST];
    const [px, py] = body.ok
      ? bodyRelativePosition(wrist, body)
      : [(0.5 - wrist.x) / 0.35, (wrist.y - 0.5) / 0.35];
    frame[POSITION_OFFSET + idx * 2] = px;
    frame[POSITION_OFFSET + idx * 2 + 1] = py;
  }

  return frame;
}

export function frameEnergy(a: number[], b: number[]): number {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] === 0 && b[i] === 0) continue;
    sum += Math.abs(a[i] - b[i]);
    n += 1;
  }
  return n === 0 ? 0 : sum / n;
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/**
 * 掐掉首尾静止段。
 * 录制 2 秒里往往前 0.5 秒还在抬手、后 0.5 秒已经放下，
 * 这些帧会把 DTW 的平均距离拉平，让不同的词看起来很像。
 * 静态词（全程没有明显运动）原样返回，不做裁剪。
 */
export function trimStaticEdges(frames: number[][], minKeep = 5): number[][] {
  if (frames.length <= minKeep + 2) return frames;

  // 用 RMS 帧距离（与 DTW 同一套度量），不用平均绝对差，两者量级差一个数量级
  const energies = frames.map((f, i) => (i === 0 ? 0 : frameDistance(f, frames[i - 1])));
  const max = Math.max(...energies);
  if (max < 0.012) return frames;

  const threshold = Math.max(0.006, max * 0.2);
  const first = energies.findIndex((e) => e > threshold);
  let last = energies.length - 1;
  while (last > 0 && energies[last] <= threshold) last -= 1;

  if (first < 0 || last - first < minKeep) return frames;

  const pad = 2;
  return frames.slice(Math.max(0, first - pad), Math.min(frames.length, last + pad + 1));
}

/** 多点平均，用于把一段手势压成一个模板向量 */
export function meanVector(frames: number[][]): number[] {
  if (frames.length === 0) return [];
  const out = new Array<number>(frames[0].length).fill(0);
  for (const f of frames) {
    for (let i = 0; i < out.length; i += 1) out[i] += f[i];
  }
  return out.map((v) => v / frames.length);
}
