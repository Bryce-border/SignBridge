import type { Landmark } from './normalize';

export interface BodyFrame {
  /** 肩中点（原始画面坐标，未镜像） */
  centerX: number;
  centerY: number;
  /** 肩宽，作为尺度基准 */
  scale: number;
  /** 是否真的检测到了人体。false 时用固定值兜底 */
  ok: boolean;
}

export const FALLBACK_BODY: BodyFrame = {
  centerX: 0.5,
  centerY: 0.5,
  scale: 0.35,
  ok: false,
};

/** MediaPipe Pose 的 33 点里，11 是左肩、12 是右肩 */
const LEFT_SHOULDER = 11;
const RIGHT_SHOULDER = 12;

/**
 * 人体参照系。
 *
 * 没有它的时候，手腕位置只能写成"画面坐标"，人站远一点、镜头偏一点，
 * 数值就全变了；而"手在胸前还是头侧"恰恰是很多词的关键差别。
 * 用肩中点和肩宽做基准，位置特征就与构图无关了。
 *
 * 思路对应参考目录里的 MediaPipe Holistic / MMPose：单人上身关键点足够。
 */
export function bodyFrameFromPose(landmarks: Landmark[] | null | undefined): BodyFrame {
  if (!landmarks || landmarks.length <= RIGHT_SHOULDER) return FALLBACK_BODY;

  const ls = landmarks[LEFT_SHOULDER];
  const rs = landmarks[RIGHT_SHOULDER];
  if (!ls || !rs) return FALLBACK_BODY;

  const scale = Math.hypot(ls.x - rs.x, ls.y - rs.y);
  // 侧身时两肩可能几乎重合，尺度会变得极小，位置特征会被放大到失真
  if (!Number.isFinite(scale) || scale < 0.05) return FALLBACK_BODY;

  return {
    centerX: (ls.x + rs.x) / 2,
    centerY: (ls.y + rs.y) / 2,
    scale,
    ok: true,
  };
}

/** 把手腕映射到"以肩中点为原点、肩宽为 1"的坐标系里 */
const LIMIT = 3;

export function bodyRelativePosition(
  wrist: Landmark,
  body: BodyFrame,
): [number, number] {
  const clamp = (v: number) => Math.max(-LIMIT, Math.min(LIMIT, v));
  return [
    clamp((body.centerX - wrist.x) / body.scale), // 镜像，和画面方向一致
    clamp((wrist.y - body.centerY) / body.scale),
  ];
}
