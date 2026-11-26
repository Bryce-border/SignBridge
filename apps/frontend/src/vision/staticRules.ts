import { HAND_FEATURES } from './constants';

export type Archetype =
  | 'open_palm'
  | 'fist'
  | 'point'
  | 'peace'
  | 'thumbs_up'
  | 'ok'
  | 'other';

export interface HandShape {
  archetype: Archetype;
  extended: boolean[];
  confidence: number;
}

const TIPS = [4, 8, 12, 16, 20];
const PIPS = [3, 6, 10, 14, 18];

function pointAt(vec: number[], index: number): [number, number] {
  const base = index * 2;
  return [vec[base] ?? 0, vec[base + 1] ?? 0];
}

function dist(a: [number, number], b: [number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

/**
 * 只判断"手形"，不判断语义。
 * 弯曲度用人话讲得清：指尖离手腕的距离是否明显大于指节离手腕的距离。
 */
export function detectHandShape(vec: number[]): HandShape {
  if (!vec || vec.length < HAND_FEATURES) {
    return { archetype: 'other', extended: [false, false, false, false, false], confidence: 0 };
  }

  const wrist = pointAt(vec, 0);
  const extended: boolean[] = [];
  let marginSum = 0;

  for (let i = 0; i < TIPS.length; i += 1) {
    const tip = pointAt(vec, TIPS[i]);
    const pip = pointAt(vec, PIPS[i]);
    const dTip = dist(tip, wrist);
    const dPip = dist(pip, wrist);
    const ratio = dPip === 0 ? 0 : dTip / dPip;
    extended.push(ratio > 1.16);
    marginSum += Math.min(1, Math.abs(ratio - 1.16) * 4);
  }

  const [thumb, index, middle, ring, pinky] = extended;
  const thumbGap = dist(pointAt(vec, 4), pointAt(vec, 8));

  let archetype: Archetype = 'other';
  if (index && middle && ring && pinky && thumb) archetype = 'open_palm';
  else if (!index && !middle && !ring && !pinky && !thumb) archetype = 'fist';
  else if (index && !middle && !ring && !pinky && !thumb) archetype = 'point';
  else if (index && middle && !ring && !pinky) archetype = 'peace';
  else if (thumb && !index && !middle && !ring && !pinky) archetype = 'thumbs_up';
  else if (thumb && index && thumbGap < 0.55 && !middle && !ring && !pinky) archetype = 'ok';

  const confidence = archetype === 'other' ? 0.2 : Math.max(0.45, Math.min(0.95, marginSum / TIPS.length + 0.35));

  return { archetype, extended, confidence: Number(confidence.toFixed(3)) };
}
