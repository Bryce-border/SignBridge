import type { Archetype } from './staticRules';

/**
 * 手形 → 词的映射。
 *
 * 重要：这不是手语结论，只是让"摄像头 → Gloss → Agent"这条链路能先跑起来的
 * 演示映射。每个词都需要手语使用者核验后，用 /collect 采集真实样本替换掉它。
 * UI 会强制显示「手形规则 · 映射待核验」，不允许被说成标准手语识别。
 */
export interface HandshapeMapping {
  gloss: string | null;
  /** 演示映射的置信度上限，刻意压低，避免看起来像"识别很准" */
  ceiling: number;
}

export const DEMO_MAPPING: Record<Archetype, HandshapeMapping> = {
  fist: { gloss: '医院', ceiling: 0.74 },
  open_palm: { gloss: '谢谢', ceiling: 0.7 },
  point: { gloss: '在哪里', ceiling: 0.72 },
  peace: { gloss: '挂号', ceiling: 0.68 },
  thumbs_up: { gloss: '帮忙', ceiling: 0.7 },
  ok: { gloss: '可以吗', ceiling: 0.66 },
  other: { gloss: null, ceiling: 0 },
};

export const MAPPING_NOTE = '手形规则 · 映射待核验';
