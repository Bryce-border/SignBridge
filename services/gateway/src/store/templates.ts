import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { suggestThreshold } from '@signbridge/shared';
import type { SaveRecordingsRequest, TemplateStatus } from '@signbridge/shared';

interface RecordingFile {
  format?: string;
  version?: string;
  signerId?: string;
  frameCount?: number;
  featureSize?: number;
  fps?: number;
  createdAt?: string;
  words?: Array<{ gloss: string; sequences: number[][][] }>;
}

const REC_DIR = (root: string) => join(root, 'data', 'recordings');
const TEMPLATE_CANONICAL = (root: string) => join(root, 'data', 'templates.json');
const TEMPLATE_PUBLIC = (root: string) => join(root, 'apps', 'frontend', 'public', 'templates.json');

function roundDeep(value: unknown, digits = 4): unknown {
  if (typeof value === 'number') return Number(value.toFixed(digits));
  if (Array.isArray(value)) return value.map((v) => roundDeep(v, digits));
  return value;
}

export function saveRecording(
  root: string,
  payload: SaveRecordingsRequest,
): { file: string; words: number; sequences: number } {
  const dir = REC_DIR(root);
  mkdirSync(dir, { recursive: true });

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = `${stamp}-${payload.signerId}.json`;
  const featureSize = payload.words[0]?.sequences[0]?.[0]?.length ?? 0;
  // 自描述格式：参考 pose-format 的做法，把维度、帧数、镜像与否都写进文件头，
  // 免得半年后拿到一份 json 不知道它是什么。
  const body = {
    format: 'signbridge.pose.v2',
    version: '2.0',
    createdAt: new Date().toISOString(),
    signerId: payload.signerId,
    frameCount: payload.frameCount ?? 16,
    featureSize,
    fps: 20,
    mirror: true,
    components: ['hand_shape', 'hand_presence', 'body_relative_position'],
    words: roundDeep(payload.words),
  };
  writeFileSync(join(dir, file), JSON.stringify(body));

  const sequences = payload.words.reduce((s, w) => s + w.sequences.length, 0);
  return { file, words: payload.words.length, sequences };
}

interface Merged {
  gloss: string;
  sequences: number[][][];
  signers: string[];
}

function readAll(root: string): {
  merged: Merged[];
  frameCount: number;
  featureSize: number;
  latest: string | null;
} {
  const dir = REC_DIR(root);
  if (!existsSync(dir)) return { merged: [], frameCount: 16, featureSize: 0, latest: null };

  const byGloss = new Map<string, Merged>();
  let frameCount = 16;
  let featureSize = 0;
  let latest: string | null = null;

  for (const name of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    let raw: RecordingFile;
    try {
      raw = JSON.parse(readFileSync(join(dir, name), 'utf-8')) as RecordingFile;
    } catch {
      continue;
    }
    if (raw.frameCount) frameCount = raw.frameCount;
    if (raw.featureSize) featureSize = raw.featureSize;
    if (raw.createdAt) latest = raw.createdAt;
    const signer = raw.signerId ?? 'unknown';

    for (const word of raw.words ?? []) {
      if (!word?.gloss || !Array.isArray(word.sequences)) continue;
      const entry = byGloss.get(word.gloss) ?? { gloss: word.gloss, sequences: [], signers: [] };
      entry.sequences.push(...word.sequences);
      if (!featureSize) featureSize = word.sequences[0]?.[0]?.length ?? 0;
      if (!entry.signers.includes(signer)) entry.signers.push(signer);
      byGloss.set(word.gloss, entry);
    }
  }

  return { merged: [...byGloss.values()], frameCount, featureSize, latest };
}

export function rebuildTemplates(root: string): {
  words: number;
  sequences: number;
  threshold: number;
  updatedAt: string | null;
} {
  const { merged, frameCount, featureSize, latest } = readAll(root);
  const threshold = suggestThreshold(
    merged.map((m) => ({ gloss: m.gloss, sequences: m.sequences })),
    frameCount,
  );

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

  const json = JSON.stringify(payload);
  mkdirSync(join(root, 'data'), { recursive: true });
  writeFileSync(TEMPLATE_CANONICAL(root), json);

  const publicDir = join(root, 'apps', 'frontend', 'public');
  mkdirSync(publicDir, { recursive: true });
  writeFileSync(TEMPLATE_PUBLIC(root), json);

  return {
    words: merged.length,
    sequences: merged.reduce((s, m) => s + m.sequences.length, 0),
    threshold,
    updatedAt: latest,
  };
}

export function templateStatus(root: string): TemplateStatus {
  const { merged, latest } = readAll(root);
  const threshold = suggestThreshold(
    merged.map((m) => ({ gloss: m.gloss, sequences: m.sequences })),
    16,
  );
  return {
    exists: merged.length > 0,
    updatedAt: latest,
    threshold,
    totalSequences: merged.reduce((s, m) => s + m.sequences.length, 0),
    words: merged.map((m) => ({ gloss: m.gloss, count: m.sequences.length, signers: m.signers })),
  };
}
