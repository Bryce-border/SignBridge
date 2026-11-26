/**
 * npm run calibrate
 * 把 data/recordings/*.json 合并成 apps/frontend/public/templates.json。
 * 正常流程下 /collect 保存时会自动重建，这个脚本用于手工整理或迁移旧数据。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { resampleFrames, suggestThreshold } from '@signbridge/shared';

const root = process.cwd();
const recDir = join(root, 'data', 'recordings');
const outPath = join(root, 'apps', 'frontend', 'public', 'templates.json');

if (!existsSync(recDir)) {
  console.error('没有 data/recordings 目录。请先在 /collect 页面录制并保存。');
  process.exit(1);
}

const files = readdirSync(recDir).filter((f) => f.endsWith('.json'));
if (files.length === 0) {
  console.error('data/recordings 里没有 json 文件。');
  process.exit(1);
}

interface Merged {
  gloss: string;
  sequences: number[][][];
  signers: string[];
}

const byGloss = new Map<string, Merged>();
let frameCount = 16;

for (const file of files) {
  const raw = JSON.parse(readFileSync(join(recDir, file), 'utf-8')) as any;
  const signer = raw.signerId ?? 'unknown';
  if (raw.frameCount) frameCount = raw.frameCount;

  const push = (gloss: string, sequence: number[][]) => {
    const entry = byGloss.get(gloss) ?? { gloss, sequences: [], signers: [] };
    entry.sequences.push(sequence);
    if (!entry.signers.includes(signer)) entry.signers.push(signer);
    byGloss.set(gloss, entry);
  };

  // v2：一次保存多个词
  if (Array.isArray(raw.words)) {
    for (const word of raw.words) {
      for (const seq of word.sequences ?? []) push(word.gloss, seq);
    }
    continue;
  }

  // 兼容旧格式
  const gloss = raw.gloss ?? file.replace(/\.json$/, '');
  if (Array.isArray(raw.sequences)) {
    for (const seq of raw.sequences) push(gloss, seq);
  } else if (Array.isArray(raw.frames) && Array.isArray(raw.frames[0])) {
    push(gloss, resampleFrames(raw.frames, frameCount));
  } else if (Array.isArray(raw.vector)) {
    push(gloss, [raw.vector]);
  } else if (Array.isArray(raw.samples)) {
    for (const s of raw.samples) {
      if (Array.isArray(s.frames) && s.frames.length) push(gloss, resampleFrames(s.frames, frameCount));
      else if (Array.isArray(s.vector)) push(gloss, [s.vector]);
    }
  }
}

const merged = [...byGloss.values()];
if (merged.length === 0) {
  console.error('没有解析出任何样本。');
  process.exit(1);
}

const threshold = suggestThreshold(
  merged.map((m) => ({ gloss: m.gloss, sequences: m.sequences })),
  frameCount,
);

const featureSize = merged[0]?.sequences[0]?.[0]?.length ?? 0;
const payload = {
  format: 'signbridge.pose.v2',
  version: '2.0',
  createdAt: new Date().toISOString(),
  frameCount,
  featureSize,
  distanceThreshold: threshold,
  source: 'data/recordings（真人采集，未核验）',
  words: merged.map((m) => ({
    gloss: m.gloss,
    signerId: m.signers.join(','),
    count: m.sequences.length,
    sequences: m.sequences,
  })),
};

mkdirSync(dirname(outPath), { recursive: true });
const json = JSON.stringify(payload);
writeFileSync(outPath, json);
writeFileSync(join(root, 'data', 'templates.json'), json);

console.log(`已生成 ${outPath}`);
console.log(`词条 ${merged.length} 个 / 样本 ${merged.reduce((s, m) => s + m.sequences.length, 0)} 段`);
console.log(`建议阈值 ${threshold}（同类样本距离的 90 分位 × 1.5）`);
for (const m of merged) {
  const flag = m.sequences.length >= 15 ? 'OK ' : 'LOW';
  console.log(`  ${flag} ${m.gloss}  ${m.sequences.length} 次  采集人：${m.signers.join(',')}`);
}
