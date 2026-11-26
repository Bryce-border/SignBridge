import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { DemoScript, Scene } from '@signbridge/shared';

export interface GlossRecord {
  gloss: string;
  pinyin: string;
  scenes: Scene[];
  meaning: string;
  usageContext: string;
  channel: 'static' | 'dynamic';
  assetId: string | null;
  source: string;
  verified: boolean;
  reviewer: string | null;
  /** 该词携带的实体槽位，用于幻觉闸门与槽位填充 */
  slots: Record<string, string>;
}

export interface KnowledgeRecord {
  id: string;
  scene: Scene;
  topic: string;
  title: string;
  body: string;
  tags: string[];
  source: string;
  verified: boolean;
}

export interface AssetRecord {
  id: string;
  gloss: string;
  mediaType: 'video' | 'gif' | 'placeholder';
  path: string;
  source: string;
  verified: boolean;
  reviewer: string | null;
  license: string;
}

export interface SignDictionarySource {
  name: string;
  url: string;
  lookupUrlPrefix: string;
  dictionaryAttribution: string;
  accessedAt: string;
  note: string;
}

export interface SignDictionaryPart {
  gloss: string;
  dictionaryLabel: string;
  signId: number;
  actionDescription: string;
  imagePath: string | null;
  imageUrl: string | null;
}

export interface SignDictionaryRecord {
  gloss: string;
  pinyin: string;
  aliases: string[];
  dictionaryLabel: string;
  confusableWith: string[];
  sharedPrefixWith: string | null;
  distinguishingPhaseStart: number | null;
  actionDescription: string | null;
  actionPhases: string[];
  imageUrl: string | null;
  imagePath: string | null;
  composedFrom: SignDictionaryPart[] | null;
  matchType: string | null;
  dictionaryStatus: string | null;
  dictionaryCandidates: string[];
  dictionaryNote: string | null;
  dictionarySignId: number | null;
  dictionarySearchRank: number | null;
  dictionaryCheckedAt: string | null;
  reviewNote: string | null;
  entryUrl: string;
  descriptionSource: string | null;
  signerVerified: boolean;
}

export interface DataBundle {
  glosses: GlossRecord[];
  signDictionary: SignDictionaryRecord[];
  signDictionarySource: SignDictionarySource;
  knowledge: KnowledgeRecord[];
  assets: AssetRecord[];
  demoScripts: DemoScript[];
  root: string;
}

function readJson<T>(path: string, fallback: T): T {
  if (!existsSync(path)) return fallback;
  try {
    return JSON.parse(readFileSync(path, 'utf-8')) as T;
  } catch (err) {
    throw new Error(`解析数据文件失败：${path} — ${(err as Error).message}`);
  }
}

/** 从 data/ 目录读取全部静态数据。JSON 是权威来源，数据库只是索引。 */
export function loadData(root: string): DataBundle {
  const dataDir = join(root, 'data');

  const glossFile = readJson<{ items: any[] }>(join(dataDir, 'glosses.json'), { items: [] });
  const glosses: GlossRecord[] = glossFile.items.map((it) => ({
    gloss: it.gloss,
    pinyin: it.pinyin ?? '',
    scenes: it.scenes ?? [],
    meaning: it.meaning ?? '',
    usageContext: it.usageContext ?? '',
    channel: it.channel === 'dynamic' ? 'dynamic' : 'static',
    assetId: it.assetId ?? null,
    source: it.source ?? 'unknown',
    verified: Boolean(it.verified),
    reviewer: it.reviewer ?? null,
    slots: it.slots ?? {},
  }));

  const dictionaryFile = readJson<{ source: SignDictionarySource; note?: string; items: any[] }>(
    join(dataDir, 'sign-dictionary', 'daily-50.json'),
    {
      source: {
        name: 'unknown',
        url: '',
        lookupUrlPrefix: '',
        dictionaryAttribution: '',
        accessedAt: '',
        note: '',
      },
      items: [],
    },
  );
  const signDictionarySource = { ...dictionaryFile.source, note: dictionaryFile.note ?? '' };
  const signDictionary: SignDictionaryRecord[] = dictionaryFile.items.map((it) => ({
    gloss: it.gloss,
    pinyin: it.pinyin ?? '',
    aliases: it.aliases ?? [],
    dictionaryLabel: it.dictionaryLabel ?? it.gloss,
    confusableWith: it.confusableWith ?? [],
    sharedPrefixWith: it.sharedPrefixWith ?? null,
    distinguishingPhaseStart: it.distinguishingPhaseStart ?? null,
    actionDescription: it.actionDescription ?? null,
    actionPhases: it.actionPhases ?? [],
    imageUrl: it.imageUrl ?? null,
    imagePath: it.imagePath ?? null,
    composedFrom: it.composedFrom ?? null,
    matchType: it.matchType ?? null,
    dictionaryStatus: it.dictionaryStatus ?? null,
    dictionaryCandidates: it.dictionaryCandidates ?? [],
    dictionaryNote: it.dictionaryNote ?? null,
    dictionarySignId: it.dictionarySignId ?? null,
    dictionarySearchRank: it.dictionarySearchRank ?? null,
    dictionaryCheckedAt: it.dictionaryCheckedAt ?? null,
    reviewNote: it.reviewNote ?? null,
    entryUrl: it.entryUrl ?? `${signDictionarySource.lookupUrlPrefix}${encodeURIComponent(it.gloss)}`,
    descriptionSource: it.descriptionSource ?? null,
    signerVerified: Boolean(it.signerVerified),
  }));

  const knowledge: KnowledgeRecord[] = [];
  for (const scene of ['hospital', 'campus', 'greeting'] as Scene[]) {
    const f = readJson<{ items: any[] }>(join(dataDir, 'scene-knowledge', `${scene}.json`), {
      items: [],
    });
    for (const it of f.items) {
      knowledge.push({
        id: it.id,
        scene,
        topic: it.topic ?? 'general',
        title: it.title ?? '',
        body: it.body ?? '',
        tags: it.tags ?? [],
        source: it.source ?? 'unknown',
        verified: Boolean(it.verified),
      });
    }
  }

  const assetFile = readJson<{ items: any[] }>(join(dataDir, 'sign-assets', 'assets.json'), {
    items: [],
  });
  const assets: AssetRecord[] = assetFile.items.map((it) => ({
    id: it.id,
    gloss: it.gloss,
    mediaType: it.mediaType ?? 'placeholder',
    path: it.path ?? '',
    source: it.source ?? 'unknown',
    verified: Boolean(it.verified),
    reviewer: it.reviewer ?? null,
    license: it.license ?? 'unknown',
  }));

  const demoFile = readJson<{ scripts: DemoScript[] }>(join(dataDir, 'demo', 'scripts.json'), {
    scripts: [],
  });

  return {
    glosses,
    signDictionary,
    signDictionarySource,
    knowledge,
    assets,
    demoScripts: demoFile.scripts,
    root,
  };
}
