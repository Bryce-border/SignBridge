/**
 * 导入外部关键点数据，转成 SignBridge 的采集格式。
 *
 * 用法：
 *   npm run import:external -- --input <file> [--format auto|holistic|json|flat84|flat42] \
 *     [--gloss <词>] [--signer <采集人>] [--fps 20] [--all] [--commit]
 *
 * 支持三种输入：
 * 1. 扁平文本：一行一帧，42 个数（单手）或 84 个数（双手）
 * 2. MediaPipe Holistic JSON：单帧/多帧/多样本/JSONL 都能读，
 *    `leftHandLandmarks`、`left_hand_landmarks`、`landmarks.left_hand` 三种命名都认
 * 3. 带标签的多样本数据集：有 label/gloss/word 字段时可按标签自动分组
 *
 * 默认只做 dry-run，不写盘。加 --commit 才会写 data/recordings 并重建模板。
 * 多样本时默认只取每个词的第一段，加 --all 才全部导入。
 *
 * 三个硬约束：
 * 1. 必须是**原始关键点**（画面坐标），不能是别人归一化过的特征向量——
 *    否则特征空间和我们的 91 维对不上，导入后也认不出来。
 * 2. 关键点必须来自同一套拓扑（MediaPipe 21 点）。换成别的模型要重新对齐。
 * 3. 授权需要你自己确认；脚本不会替你判断许可证。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { dtwDistance, resampleFrames, suggestThreshold } from '@signbridge/shared';
import { buildFrame, trimStaticEdges } from '../apps/frontend/src/vision/normalize';
import { FALLBACK_BODY, bodyFrameFromPose } from '../apps/frontend/src/vision/body';
import type { BodyFrame } from '../apps/frontend/src/vision/body';
import { PRESENCE_OFFSET } from '../apps/frontend/src/vision/constants';
import { trackHands, wristOf } from '../apps/frontend/src/vision/tracking';
import type { TrackedHand } from '../apps/frontend/src/vision/tracking';
import { rebuildTemplates } from '../services/gateway/src/store/templates';

const FRAME_COUNT = 16;

/* ------------------------------------------------------------------ *
 * 参数
 * ------------------------------------------------------------------ */

function arg(name: string, fallback?: string): string | undefined {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx >= 0 && process.argv[idx + 1] && !process.argv[idx + 1].startsWith('--')) {
    return process.argv[idx + 1];
  }
  return process.argv.includes(`--${name}`) ? 'true' : fallback;
}

type Format = 'auto' | 'holistic' | 'json' | 'flat84' | 'flat42';

const input = arg('input');
const format = (arg('format', 'auto') ?? 'auto') as Format;
const glossArg = arg('gloss');
const signer = arg('signer', 'external');
const fps = Number(arg('fps', '20')) || 20;
const importAll = process.argv.includes('--all');
const commit = process.argv.includes('--commit');

if (!input) {
  console.error(
    [
      '缺少参数：--input <file>',
      '',
      '用法：',
      '  npm run import:external -- --input data.json --gloss 你好 --signer S01',
      '  npm run import:external -- --input dataset.json --all --commit',
      '',
      '可选：--format auto|holistic|json|flat84|flat42  --fps 20  --all  --commit',
    ].join('\n'),
  );
  process.exit(1);
}
if (!existsSync(input)) {
  console.error(`找不到文件：${input}`);
  process.exit(1);
}

/* ------------------------------------------------------------------ *
 * 结构解析
 * ------------------------------------------------------------------ */

type Pt = { x: number; y: number };
type Handedness = 'Left' | 'Right' | 'Unknown';

interface RawHand {
  points: Pt[];
  handedness: Handedness;
}
interface RawFrame {
  hands: RawHand[];
  pose: Pt[] | null;
}
interface Sample {
  label: string | null;
  frames: RawFrame[];
}

/** 键名归一：`left_hand_landmarks` 与 `leftHandLandmarks` 视作同一个字段 */
const normalizeKey = (s: string) => s.toLowerCase().replace(/[_\-\s]/g, '');

function pick(node: Record<string, unknown>, keys: readonly string[]): unknown {
  const map = new Map<string, string>();
  for (const key of Object.keys(node)) map.set(normalizeKey(key), key);
  for (const key of keys) {
    const real = map.get(normalizeKey(key));
    if (real !== undefined) return node[real];
  }
  return undefined;
}

const isPoint = (v: unknown): v is Pt =>
  typeof v === 'object' &&
  v !== null &&
  Number.isFinite((v as Pt).x) &&
  Number.isFinite((v as Pt).y);

const POSE_KEYS = ['poseLandmarks', 'pose_landmarks', 'pose', 'poseLandmark', 'bodyLandmarks'];
const LEFT_KEYS = [
  'leftHandLandmarks',
  'left_hand_landmarks',
  'leftHand',
  'left_hand',
  'leftHands',
  'left',
];
const RIGHT_KEYS = [
  'rightHandLandmarks',
  'right_hand_landmarks',
  'rightHand',
  'right_hand',
  'rightHands',
  'right',
];
const HANDS_KEYS = ['hands', 'handLandmarks', 'hand_landmarks', 'multiHandLandmarks'];
const LABEL_KEYS = ['label', 'gloss', 'word', 'target', 'category', 'class', 'text', 'name'];
const FRAME_LIST_KEYS = ['frames', 'frame', 'sequence', 'landmarkFrames', 'keypoints'];
const SAMPLE_LIST_KEYS = ['samples', 'instances', 'items', 'records', 'clips', 'videos', 'sequences'];

/** 整只手都在原点或全是 -1，视为这一帧没检测到这只手 */
function isEmptyHand(points: Pt[]): boolean {
  if (points.length === 0) return true;
  if (points.every((p) => Math.abs(p.x) < 1e-9 && Math.abs(p.y) < 1e-9)) return true;
  if (points.every((p) => p.x < -0.5 && p.y < -0.5)) return true;
  return points.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y));
}

function parsePointList(value: unknown): Pt[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;

  // 扁平数字：按 21 点反推步长，兼容 xyz（步长 3）与 xy（步长 2）
  if (value.every((v) => typeof v === 'number')) {
    const nums = value as number[];
    const stride = nums.length / 21;
    if (Number.isInteger(stride) && stride >= 2) {
      return Array.from({ length: 21 }, (_, i) => ({
        x: nums[i * stride],
        y: nums[i * stride + 1],
      }));
    }
    if (nums.length % 2 === 0) {
      return Array.from({ length: nums.length / 2 }, (_, i) => ({
        x: nums[i * 2],
        y: nums[i * 2 + 1],
      }));
    }
    return null;
  }

  if (value.every(isPoint)) {
    return (value as Pt[]).map((p) => ({ x: p.x, y: p.y }));
  }

  // 点对形式：[[x, y], ...] 或 [[x, y, z], ...]
  if (
    value.every(
      (v) => Array.isArray(v) && v.length >= 2 && typeof v[0] === 'number' && typeof v[1] === 'number',
    )
  ) {
    return (value as number[][]).map((p) => ({ x: p[0], y: p[1] }));
  }

  return null;
}

function toHandedness(value: unknown): Handedness {
  // tasks-vision 的格式是 [{ categoryName: 'Left', score: 0.99 }]
  const raw = Array.isArray(value) ? value[0] : value;
  const text =
    typeof raw === 'string'
      ? raw
      : raw && typeof raw === 'object'
        ? String(
            (raw as Record<string, unknown>).categoryName ??
              (raw as Record<string, unknown>).displayName ??
              (raw as Record<string, unknown>).label ??
              '',
          )
        : '';
  if (/left/i.test(text)) return 'Left';
  if (/right/i.test(text)) return 'Right';
  return 'Unknown';
}

function parseHand(value: unknown, fallback: Handedness): RawHand | null {
  if (Array.isArray(value)) {
    const points = parsePointList(value);
    return points && !isEmptyHand(points) ? { points, handedness: fallback } : null;
  }
  if (!value || typeof value !== 'object') return null;

  const obj = value as Record<string, unknown>;
  const handedness = toHandedness(pick(obj, ['handedness', 'handed', 'type', 'side', 'label'])) ||
    fallback;
  const inner = pick(obj, ['landmarks', 'points', 'keypoints', 'landmark']);
  const points = parsePointList(inner);
  return points && !isEmptyHand(points) ? { points, handedness } : null;
}

/** 把 `{ landmarks: { left_hand: [...] } }` 这类外壳剥掉 */
function unwrapFrame(node: Record<string, unknown>): Record<string, unknown> {
  const hasOwnKeys =
    pick(node, POSE_KEYS) !== undefined ||
    pick(node, LEFT_KEYS) !== undefined ||
    pick(node, RIGHT_KEYS) !== undefined ||
    pick(node, HANDS_KEYS) !== undefined;
  if (hasOwnKeys) return node;

  const nested = pick(node, ['landmarks', 'results', 'result', 'data', 'pose']);
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
    return nested as Record<string, unknown>;
  }
  return node;
}

function parseFrame(value: unknown): RawFrame | null {
  if (value === null || value === undefined) return null;

  if (Array.isArray(value)) {
    // 扁平数字：是 42 的整数倍且 >= 84 时按双手切（84 个数既可能是两只手，也可能是单手带 visibility）
    if (value.length > 0 && value.every((v) => typeof v === 'number')) {
      const nums = value as number[];
      const hands: RawHand[] = [];
      if (nums.length % 42 === 0 && nums.length >= 84) {
        for (let h = 0; h < nums.length / 42; h += 1) {
          const hand = parseHand(nums.slice(h * 42, h * 42 + 42), 'Unknown');
          if (hand) hands.push(hand);
        }
      } else {
        const hand = parseHand(nums, 'Unknown');
        if (hand) hands.push(hand);
      }
      return { hands, pose: null };
    }

    // 21 个点对象，或 21 个 [x, y] 点对 → 单手
    if (value.every(isPoint) || value.every((v) => Array.isArray(v) && v.length >= 2)) {
      const hand = parseHand(value, 'Unknown');
      return { hands: hand ? [hand] : [], pose: null };
    }
    const hands = value
      .map((h) => parseHand(h, 'Unknown'))
      .filter((h): h is RawHand => h !== null);
    return { hands, pose: null };
  }

  if (typeof value !== 'object') return null;
  const obj = unwrapFrame(value as Record<string, unknown>);

  const pose = parsePointList(pick(obj, POSE_KEYS));
  const hands: RawHand[] = [];

  const left = parseHand(pick(obj, LEFT_KEYS), 'Left');
  if (left) hands.push(left);
  const right = parseHand(pick(obj, RIGHT_KEYS), 'Right');
  if (right) hands.push(right);

  if (hands.length === 0) {
    const rawHands = pick(obj, HANDS_KEYS);
    if (Array.isArray(rawHands)) {
      for (const h of rawHands) {
        const parsed = parseHand(h, 'Unknown');
        if (parsed) hands.push(parsed);
      }
    }
  }

  if (!pose && hands.length === 0) return null;
  return { hands, pose };
}

function parseLabel(node: unknown): string | null {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return null;
  const value = pick(node as Record<string, unknown>, LABEL_KEYS);
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function isSampleLike(node: unknown): boolean {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
  return FRAME_LIST_KEYS.some((key) => {
    const v = pick(node as Record<string, unknown>, [key]);
    return Array.isArray(v) && v.length > 0;
  });
}

function interpretSample(node: unknown): Sample {
  const label = parseLabel(node);

  if (Array.isArray(node)) {
    return {
      label,
      frames: node.map(parseFrame).filter((f): f is RawFrame => f !== null),
    };
  }
  if (node && typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    const listKey = FRAME_LIST_KEYS.map((k) => pick(obj, [k])).find(
      (v) => Array.isArray(v) && v.length > 0,
    );
    if (Array.isArray(listKey)) {
      return {
        label,
        frames: listKey.map(parseFrame).filter((f): f is RawFrame => f !== null),
      };
    }
  }

  const single = parseFrame(node);
  return { label, frames: single ? [single] : [] };
}

function interpretJson(data: unknown): Sample[] {
  if (Array.isArray(data)) {
    if (data.length === 0) return [];
    if (data.some(isSampleLike) && data.every((d) => isSampleLike(d) || Array.isArray(d))) {
      return data.map(interpretSample).filter((s) => s.frames.length > 0);
    }
    // 数组本身就是帧列表
    return [
      {
        label: null,
        frames: data.map(parseFrame).filter((f): f is RawFrame => f !== null),
      },
    ];
  }

  if (!data || typeof data !== 'object') return [];
  const obj = data as Record<string, unknown>;

  // 多样本容器
  for (const key of SAMPLE_LIST_KEYS) {
    const list = pick(obj, [key]);
    if (Array.isArray(list) && list.length > 0 && list.some(isSampleLike)) {
      return list.map(interpretSample).filter((s) => s.frames.length > 0);
    }
  }

  // 单样本容器
  for (const key of FRAME_LIST_KEYS) {
    const list = pick(obj, [key]);
    if (Array.isArray(list) && list.length > 0) {
      return [
        {
          label: parseLabel(obj),
          frames: list.map(parseFrame).filter((f): f is RawFrame => f !== null),
        },
      ];
    }
  }

  // 单帧
  const single = parseFrame(obj);
  return single ? [{ label: parseLabel(obj), frames: [single] }] : [];
}

function loadFlat(text: string, perLine: 'auto' | number): RawFrame[] {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const frames: RawFrame[] = [];

  for (const line of lines) {
    const nums = line.split(/[\s,]+/).map(Number);
    if (nums.some((n) => !Number.isFinite(n))) continue;

    let hands: RawHand[] = [];
    if (perLine === 'auto') {
      // 每行 84 个数 = 双手，42 = 单手
      const handCount = Math.floor(nums.length / 42);
      for (let h = 0; h < handCount; h += 1) {
        const hand = parseHand(nums.slice(h * 42, h * 42 + 42), 'Unknown');
        if (hand) hands.push(hand);
      }
    } else {
      const hand = parseHand(nums.slice(0, perLine), 'Unknown');
      if (hand) hands = [hand];
    }
    frames.push({ hands, pose: null });
  }
  return frames;
}

function loadSamples(raw: string): { samples: Sample[]; notes: string[] } {
  const notes: string[] = [];
  const trimmed = raw.trim();

  const looksJson =
    format === 'json' || format === 'holistic' || trimmed.startsWith('{') || trimmed.startsWith('[');

  if (!looksJson || format === 'flat84' || format === 'flat42') {
    const perLine = format === 'flat42' ? 42 : 'auto';
    return { samples: [{ label: null, frames: loadFlat(trimmed, perLine) }], notes };
  }

  try {
    return { samples: interpretJson(JSON.parse(trimmed)), notes };
  } catch {
    // JSONL：一行一个样本
    const lines = trimmed.split('\n').map((l) => l.trim()).filter(Boolean);
    const parsed: unknown[] = [];
    for (const line of lines) {
      try {
        parsed.push(JSON.parse(line));
      } catch {
        notes.push('有一行既不是合法 JSON 也不是 JSONL，已跳过');
      }
    }
    const samples = parsed.flatMap((item) => interpretJson(item));
    return { samples, notes };
  }
}

/* ------------------------------------------------------------------ *
 * 特征转换
 * ------------------------------------------------------------------ */

function convert(sample: Sample, withTracking: boolean): { frames: number[][]; bodyOk: number } {
  let prev: Array<Pt | null> = [null, null];
  let bodyOk = 0;

  const frames = sample.frames.map((frame) => {
    const detected: TrackedHand[] = frame.hands.map((h) => ({
      points: h.points,
      score: 0.9,
      handedness: h.handedness,
    }));

    const body: BodyFrame = bodyFrameFromPose(frame.pose ?? undefined);
    if (body.ok) bodyOk += 1;

    if (!withTracking) return buildFrame(detected, body);

    const slots = trackHands(detected, prev);
    prev = wristOf(slots);
    return buildFrame(slots, body);
  });

  return { frames, bodyOk };
}

function meanMotion(seq: number[][]): number {
  if (seq.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < seq.length; i += 1) {
    let sum = 0;
    for (let k = 0; k < seq[i].length; k += 1) {
      const d = seq[i][k] - seq[i - 1][k];
      sum += d * d;
    }
    total += Math.sqrt(sum / seq[i].length);
  }
  return total / (seq.length - 1);
}

const handsInFrame = (frame: number[]) =>
  Number(frame[PRESENCE_OFFSET] > 0) + Number(frame[PRESENCE_OFFSET + 1] > 0);

function hasAnyHand(frames: number[][]): boolean {
  return frames.some((f) => handsInFrame(f) > 0);
}

/* ------------------------------------------------------------------ *
 * 主流程
 * ------------------------------------------------------------------ */

const raw = readFileSync(input, 'utf-8');
const { samples, notes } = loadSamples(raw);

if (samples.length === 0) {
  console.error('没有解析出任何帧。请确认文件格式，或用 --format 指定。');
  process.exit(1);
}

const totalFrames = samples.reduce((s, x) => s + x.frames.length, 0);
if (totalFrames < 5) {
  console.error(`有效帧太少（${totalFrames}），至少需要 5 帧`);
  process.exit(1);
}

// ---------- 按标签分组 ----------
const groups = new Map<string, Sample[]>();
if (glossArg) {
  groups.set(glossArg, samples);
} else {
  for (const sample of samples) {
    if (!sample.label) {
      console.error(
        '文件里没有标签字段，请用 --gloss <词> 指定；' +
          '或确认样本带 label / gloss / word 之一。',
      );
      process.exit(1);
    }
    const list = groups.get(sample.label) ?? [];
    list.push(sample);
    groups.set(sample.label, list);
  }
}

// ---------- 坐标范围检查 ----------
const allPoints = samples.flatMap((s) => s.frames.flatMap((f) => f.hands.flatMap((h) => h.points)));
const xs = allPoints.map((p) => p.x);
const ys = allPoints.map((p) => p.y);
const min = Math.min(...xs, ...ys);
const max = Math.max(...xs, ...ys);
if (allPoints.some((p) => p.x < -1.2 || p.x > 2.2 || p.y < -1.2 || p.y > 2.2)) {
  console.warn(
    `⚠ 坐标范围 ${min.toFixed(2)}~${max.toFixed(2)} 不像画面归一化坐标。` +
      '如果这是别人归一化过的特征向量，导入后特征空间会对不上。',
  );
}
if (allPoints.length === 0) {
  console.error('解析出的关键点全是空的，检查字段名是否为 leftHandLandmarks / left_hand_landmarks。');
  process.exit(1);
}

console.log('—— 导入预检 ——');
console.log(`文件：${basename(input)}`);
console.log(`解析：${samples.length} 段样本 / ${totalFrames} 帧 / ${allPoints.length} 个关键点`);
console.log(`坐标范围：${min.toFixed(3)} ~ ${max.toFixed(3)}`);
const withPose = samples.reduce((s, x) => s + convert(x, false).bodyOk, 0);
if (withPose > 0) {
  console.log(`人体参照：${withPose}/${totalFrames} 帧有姿态关键点，位置特征按肩部归一化`);
} else {
  console.log('人体参照：无姿态关键点，位置特征退回画面坐标（可用，但换机位会漂）');
}
for (const note of notes) console.log(`· ${note}`);

// ---------- 逐词转换 ----------
interface Prepared {
  gloss: string;
  sequences: number[][][];
  attempted: number;
  skipped: number;
  motion: number;
  twoHandRatio: number;
  rawVsTracked: number;
}

const prepared: Prepared[] = [];

for (const [gloss, list] of groups) {
  const use = importAll ? list : list.slice(0, 1);
  if (!importAll && list.length > 1) {
    console.log(
      `\n「${gloss}」共 ${list.length} 段，未加 --all 只导入第 1 段（其余 ${list.length - 1} 段跳过）`,
    );
  } else if (list.length > 1) {
    console.log(`\n「${gloss}」共 ${list.length} 段，全部导入`);
  }

  const sequences: number[][][] = [];
  let skipped = 0;
  let motionSum = 0;
  let twoHandFrames = 0;
  let motionRawSum = 0;

  for (const sample of use) {
    const { frames } = convert(sample, true);
    const { frames: rawFrames } = convert(sample, false);

    if (!hasAnyHand(frames)) {
      skipped += 1;
      continue;
    }
    const trimmed = trimStaticEdges(frames);
    if (trimmed.length < 4) {
      skipped += 1;
      continue;
    }

    const seq = resampleFrames(trimmed, FRAME_COUNT);
    sequences.push(seq.map((f) => f.map((v) => Number(v.toFixed(4)))));
    motionSum += meanMotion(seq);
    motionRawSum += meanMotion(resampleFrames(trimStaticEdges(rawFrames), FRAME_COUNT));
    twoHandFrames += seq.filter((f) => handsInFrame(f) === 2).length / seq.length;
  }

  if (sequences.length === 0) {
    console.warn(`⚠「${gloss}」没有任何可用片段（全部被质量检查拦下）`);
    continue;
  }

  prepared.push({
    gloss,
    sequences,
    attempted: use.length,
    skipped,
    motion: motionSum / sequences.length,
    twoHandRatio: twoHandFrames / sequences.length,
    rawVsTracked: motionRawSum / Math.max(1, sequences.length),
  });
}

if (prepared.length === 0) {
  console.error('没有任何序列通过质量检查，未写盘。');
  process.exit(1);
}

// ---------- 逐词报告 ----------
for (const p of prepared) {
  const dims = p.sequences[0][0].length;
  console.log(`\n「${p.gloss}」${p.sequences.length} 段 × ${FRAME_COUNT} 帧 × ${dims} 维`);
  console.log(`  平均帧间运动 ${p.motion.toFixed(4)}（不做双手跟踪时 ${p.rawVsTracked.toFixed(4)}）`);
  console.log(`  双手帧占比 ${(p.twoHandRatio * 100).toFixed(0)}%`);
  if (p.skipped > 0) console.log(`  跳过 ${p.skipped} 段（无手或过短）`);
  if (p.rawVsTracked > p.motion * 2) {
    console.log('  → 差别很大：这份数据存在左右手槽位互换，导入时已修正');
  }
  if (p.motion < 0.004) {
    console.log('  ⚠ 动作幅度很小，可能不是动态词，或被裁过');
  }

  // 类内离散度：同词不同片段之间的距离，直接决定这个词能不能被认出来
  if (p.sequences.length >= 2) {
    const dists: number[] = [];
    for (let i = 0; i < p.sequences.length; i += 1) {
      for (let j = i + 1; j < p.sequences.length; j += 1) {
        dists.push(dtwDistance(p.sequences[i], p.sequences[j]));
      }
    }
    dists.sort((a, b) => a - b);
    const median = dists[Math.floor(dists.length / 2)];
    const p90 = dists[Math.min(dists.length - 1, Math.floor(dists.length * 0.9))];
    console.log(
      `  类内距离：中位 ${median.toFixed(3)} / p90 ${p90.toFixed(3)}` +
        (p90 > 0.3 ? '  ⚠ 偏大，同一个人同一词的两次录制差异太大' : ''),
    );
  }
}

const threshold = suggestThreshold(
  prepared.map((p) => ({ gloss: p.gloss, sequences: p.sequences })),
  FRAME_COUNT,
);
console.log(`\n建议拒识阈值：${threshold}（按目前样本的类内离散度推算）`);

if (!commit) {
  console.log('\n[dry-run] 未写盘。确认无误后加 --commit。');
  console.log('提醒：外部数据的授权需要你自己确认，脚本不替你做这个判断。');
  process.exit(0);
}

// ---------- 写盘 ----------
const dir = join(process.cwd(), 'data', 'recordings');
mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const file = `${stamp}-${signer}.json`;
const featureSize = prepared[0].sequences[0][0].length;

writeFileSync(
  join(dir, file),
  JSON.stringify({
    format: 'signbridge.pose.v2',
    version: '2.0',
    createdAt: new Date().toISOString(),
    signerId: signer,
    frameCount: FRAME_COUNT,
    featureSize,
    fps,
    mirror: true,
    components: ['hand_shape', 'hand_presence', 'body_relative_position'],
    source: `external:${basename(input)}`,
    sourceFormat: format,
    license: 'UNVERIFIED — 使用前请自行确认授权',
    words: prepared.map((p) => ({ gloss: p.gloss, sequences: p.sequences })),
  }),
);

const rebuilt = rebuildTemplates(process.cwd());
console.log('\n—— 已写入 ——');
console.log(`文件：data/recordings/${file}`);
console.log(
  `模板：${rebuilt.words} 词 / ${rebuilt.sequences} 段，阈值 ${rebuilt.threshold}（已写入 public/templates.json）`,
);
console.log('注意：这段数据标了 license=UNVERIFIED，对外演示前请确认来源。');
