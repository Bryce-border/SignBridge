import type { Landmark } from './normalize';

export interface TrackedHand {
  points: Landmark[];
  score: number;
  handedness: string;
}

const dist = (a: Landmark, b: Landmark) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * 双手槽位跟踪。
 *
 * 为什么需要：MediaPipe 每帧给的 handedness 置信度会抖动，如果按分数排序，
 * 同一只手会在槽位 0/1 之间来回跳。特征向量随之跳变，DTW 距离会被撑爆、
 * 分段器的能量也会误判成"在动"。
 *
 * 做法：用相邻帧手腕距离做最小代价分配，保持身份连续。
 * 思路参考 Lanta-CSLR 的 correct_hands()（第一帧按质心定序，后续按距离判是否交换），
 * 这里改成逐帧最小代价匹配，不再依赖"第一帧"这个脆弱假设。
 */
export function trackHands(
  hands: TrackedHand[],
  previous: Array<Landmark | null>,
): Array<TrackedHand | null> {
  if (hands.length === 0) return [null, null];

  if (hands.length === 1) {
    const hand = hands[0];
    const [p0, p1] = previous;
    if (!p0 && !p1) return [hand, null];
    const d0 = p0 ? dist(hand.points[0], p0) : Number.POSITIVE_INFINITY;
    const d1 = p1 ? dist(hand.points[0], p1) : Number.POSITIVE_INFINITY;
    return d0 <= d1 ? [hand, null] : [null, hand];
  }

  const [a, b] = hands;
  const [p0, p1] = previous;

  if (!p0 && !p1) {
    // 首帧：左边那只放槽位 0，保证确定性
    return a.points[0].x <= b.points[0].x ? [a, b] : [b, a];
  }

  const cost = (hand: TrackedHand, prev: Landmark | null) =>
    prev ? dist(hand.points[0], prev) : 0.5;

  const direct = cost(a, p0) + cost(b, p1);
  const swapped = cost(a, p1) + cost(b, p0);
  return direct <= swapped ? [a, b] : [b, a];
}

export function wristOf(slots: Array<TrackedHand | null>): Array<Landmark | null> {
  return slots.map((s) => (s ? s.points[0] : null));
}
