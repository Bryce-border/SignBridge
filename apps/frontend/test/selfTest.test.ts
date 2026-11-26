import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runLeaveOneOut } from '../src/vision/selfTest';

const DIM = 91;
const FRAMES = 16;

/** 固定种子的伪随机，保证测试可复现 */
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

function makeSequence(shape: (t: number, i: number) => number[], seed: number, noise = 0.01) {
  const rand = rng(seed);
  return Array.from({ length: FRAMES }, (_, i) => {
    const base = new Array<number>(DIM).fill(0);
    const values = shape(i / (FRAMES - 1), i);
    values.forEach((v, k) => {
      base[k] = v;
    });
    // 落在"手形"维度的抖动，模拟同一个人每次比划的差异
    for (let k = 0; k < 42; k += 1) base[k] += (rand() - 0.5) * noise;
    return base;
  });
}

function buildWords(counts: Record<string, number>, seed = 7) {
  const pool: Array<{ gloss: string; sequence: number[][] }> = [];
  const shapes: Record<string, (t: number) => number[]> = {
    // 竖直方向移动
    你好: (t) => [0.9 - 0.7 * t],
    // 水平方向移动
    谢谢: (t) => [0, 0.9 - 0.7 * t],
    // 画圈
    早上好: (t) => [0.3 * Math.cos(t * Math.PI * 2), 0.3 * Math.sin(t * Math.PI * 2)],
  };

  let n = 0;
  for (const [gloss, count] of Object.entries(counts)) {
    const shape = shapes[gloss] ?? ((t: number) => [t]);
    for (let i = 0; i < count; i += 1) {
      n += 1;
      pool.push({ gloss, sequence: makeSequence(shape, seed + n * 13) });
    }
  }
  return pool;
}

test('三个动作差异明显时，留一准确率应该很高', () => {
  const outcome = runLeaveOneOut(buildWords({ 你好: 6, 谢谢: 6, 早上好: 6 }));

  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;

  assert.ok(
    outcome.result.accuracy >= 0.9,
    `准确率过低：${outcome.result.accuracy.toFixed(2)}`,
  );
  assert.equal(outcome.result.verdict, 'good');
  assert.equal(outcome.result.rejected, 0, '差异明显时不该出现拒识');
  assert.equal(outcome.result.weakest.length, 0, '不该有混淆对');
});

test('两个动作几乎相同时，应该被判为分不开并指出混淆对', () => {
  // 用同一个形状，只有噪声不同：类内与类间距离接近
  const rand = rng(99);
  const pool = [
    ...Array.from({ length: 6 }, () => ({
      gloss: '你好',
      sequence: makeSequence((t) => [0.5 - 0.3 * t], Math.floor(rand() * 1e6)),
    })),
    ...Array.from({ length: 6 }, () => ({
      gloss: '谢谢',
      sequence: makeSequence((t) => [0.5 - 0.3 * t], Math.floor(rand() * 1e6)),
    })),
  ];

  const outcome = runLeaveOneOut(pool);
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;

  assert.ok(
    outcome.result.accuracy <= 0.7,
    `本该分不开，却报出 ${outcome.result.accuracy.toFixed(2)}`,
  );
  assert.notEqual(outcome.result.verdict, 'good');
  assert.ok(outcome.result.weakest.length > 0, '应该报出最容易混的组合');
  assert.match(outcome.result.weakest[0].pair, /→/);
});

test('某个词段数不足时不参与验证，并如实列出', () => {
  const outcome = runLeaveOneOut(buildWords({ 你好: 6, 谢谢: 6, 早上好: 2 }));

  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;

  assert.deepEqual(outcome.result.excluded, ['早上好']);
  assert.equal(outcome.result.words.length, 2);
});

test('只有一个词达标时不给结论', () => {
  const outcome = runLeaveOneOut(buildWords({ 你好: 6, 谢谢: 2 }));

  assert.equal(outcome.ok, false);
  if (outcome.ok) return;

  assert.match(outcome.reason, /至少要有 2 个词/);
  assert.deepEqual(outcome.excluded, ['谢谢']);
});

test('明显离群的样本应该被拒识，而不是硬塞给某个词', () => {
  const pool = buildWords({ 你好: 6, 谢谢: 6 });
  // 加一段完全不在同一量级的序列，模拟录制时手甩出画面
  pool.push({
    gloss: '你好',
    sequence: Array.from({ length: FRAMES }, () =>
      new Array<number>(DIM).fill(0).map((_, k) => (k < 42 ? 3 + k * 0.01 : 0)),
    ),
  });

  const outcome = runLeaveOneOut(pool);
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;

  assert.ok(outcome.result.rejected >= 1, '离群样本应该被拒识');
});

test('段数超过上限时抽样，并标记 capped', () => {
  const outcome = runLeaveOneOut(buildWords({ 你好: 14, 谢谢: 14 }));
  assert.equal(outcome.ok, true);
  if (!outcome.ok) return;

  assert.equal(outcome.result.capped, true);
  for (const word of outcome.result.words) {
    assert.equal(word.count, 10);
  }
  assert.equal(outcome.result.total, 20);
});
