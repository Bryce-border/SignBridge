/**
 * 数据一致性检查：npm run validate:data
 * 目标是让"数据改坏了"在启动前就暴露，而不是演示时才发现。
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const errors = [];
const warns = [];

function readJson(rel, fallback) {
  const p = join(root, rel);
  if (!existsSync(p)) {
    errors.push(`缺少文件：${rel}`);
    return fallback;
  }
  try {
    return JSON.parse(readFileSync(p, 'utf-8'));
  } catch (err) {
    errors.push(`${rel} 不是合法 JSON：${err.message}`);
    return fallback;
  }
}

const glossFile = readJson('data/glosses.json', { items: [] });
const assetFile = readJson('data/sign-assets/assets.json', { items: [] });
const signDictionaryFile = readJson('data/sign-dictionary/daily-50.json', { source: {}, items: [] });
const glosses = glossFile.items ?? [];
const assets = assetFile.items ?? [];
const signDictionary = signDictionaryFile.items ?? [];

const glossNames = new Set();
const assetIds = new Set();
const assetByGloss = new Set();

for (const g of glosses) {
  if (!g.gloss) errors.push('glosses.json 存在空词条');
  if (glossNames.has(g.gloss)) errors.push(`Gloss 重复：${g.gloss}`);
  glossNames.add(g.gloss);
  if (!Array.isArray(g.scenes) || g.scenes.length === 0) errors.push(`「${g.gloss}」缺少 scenes`);
  if (!['static', 'dynamic'].includes(g.channel)) errors.push(`「${g.gloss}」channel 非法：${g.channel}`);
  if (typeof g.verified !== 'boolean') errors.push(`「${g.gloss}」verified 必须是布尔值`);
  if (g.verified && !g.reviewer) warns.push(`「${g.gloss}」标为已核验但没有 reviewer`);
}

if (signDictionary.length !== 50) {
  errors.push(`日常手语词库应有 50 条，当前为 ${signDictionary.length} 条`);
}
const dictionaryGlosses = new Set();
const dictionaryKinds = new Map();
const dictionaryImagePaths = new Set();
const dictionaryImageDir = join(root, 'data', 'sign-dictionary');

function validateDictionaryImage(imagePath, gloss) {
  if (imagePath == null) return;
  if (typeof imagePath !== 'string' || !/^images\/[A-Za-z0-9][A-Za-z0-9._-]*\.(png|jpe?g|webp)$/i.test(imagePath)) {
    errors.push(`日常手语词条「${gloss}」的图片路径非法：${imagePath}`);
    return;
  }
  if (!existsSync(join(dictionaryImageDir, imagePath))) {
    errors.push(`日常手语词条「${gloss}」引用了不存在的图片：${imagePath}`);
    return;
  }
  dictionaryImagePaths.add(imagePath);
}

for (const item of signDictionary) {
  if (!item.gloss) errors.push('daily-50.json 存在空词条');
  if (dictionaryGlosses.has(item.gloss)) errors.push(`日常手语词条重复：${item.gloss}`);
  dictionaryGlosses.add(item.gloss);
  if (!item.pinyin) errors.push(`日常手语词条「${item.gloss}」缺少拼音检索键`);
  if (item.actionDescription != null && typeof item.actionDescription !== 'string') {
    errors.push(`日常手语词条「${item.gloss}」的 actionDescription 必须是文本或 null`);
  }
  if (item.actionDescription && (!Array.isArray(item.actionPhases) || item.actionPhases.length === 0)) {
    errors.push(`日常手语词条「${item.gloss}」已有动作说明但缺少 actionPhases`);
  }
  if (!Array.isArray(item.aliases ?? [])) {
    errors.push(`日常手语词条「${item.gloss}」的 aliases 必须是数组`);
  }
  if (!Array.isArray(item.actionPhases ?? []) || item.actionPhases.some((phase) => !phase?.trim())) {
    errors.push(`日常手语词条「${item.gloss}」的 actionPhases 含有空阶段或不是数组`);
  }
  if (!['exact', 'partial', 'composed', 'candidate_entry'].includes(item.matchType)) {
    errors.push(`日常手语词条「${item.gloss}」缺少有效 matchType：${item.matchType}`);
  } else {
    dictionaryKinds.set(item.matchType, (dictionaryKinds.get(item.matchType) ?? 0) + 1);
  }
  if (item.dictionaryStatus != null && !['not_found', 'needs_review'].includes(item.dictionaryStatus)) {
    errors.push(`日常手语词条「${item.gloss}」的 dictionaryStatus 非法：${item.dictionaryStatus}`);
  }
  if (item.dictionaryStatus === 'not_found' && item.matchType !== 'composed') {
    errors.push(`日常手语词条「${item.gloss}」标记 not_found 但没有标为拼合条目`);
  }
  validateDictionaryImage(item.imagePath, item.gloss);
  if (item.composedFrom != null) {
    if (!Array.isArray(item.composedFrom) || item.composedFrom.length === 0) {
      errors.push(`日常手语词条「${item.gloss}」的 composedFrom 必须包含词典部件`);
    } else {
      for (const part of item.composedFrom) {
        if (!part.gloss || !part.actionDescription || !Number.isInteger(part.signId)) {
          errors.push(`日常手语词条「${item.gloss}」包含字段不完整的拼合部件`);
        }
        validateDictionaryImage(part.imagePath, `${item.gloss}/${part.gloss}`);
      }
    }
  }
  if (item.dictionaryCandidates != null && !Array.isArray(item.dictionaryCandidates)) {
    errors.push(`日常手语词条「${item.gloss}」的 dictionaryCandidates 必须是数组`);
  }
  if (item.matchType === 'partial' || item.matchType === 'candidate_entry') {
    warns.push(`日常手语词条「${item.gloss}」使用${item.matchType === 'partial' ? '基词释义' : '备选词条'}，待手语使用者确认整词对应关系`);
  }
  if (item.sharedPrefixWith && !signDictionary.some((candidate) => candidate.gloss === item.sharedPrefixWith)) {
    errors.push(`日常手语词条「${item.gloss}」引用了不存在的共用前段词条 ${item.sharedPrefixWith}`);
  }
  if (item.distinguishingPhaseStart && item.distinguishingPhaseStart > (item.actionPhases?.length ?? 0)) {
    errors.push(`日常手语词条「${item.gloss}」的区别动作阶段超出 actionPhases`);
  }
  if (item.signerVerified === true && !item.reviewer) {
    warns.push(`日常手语词条「${item.gloss}」已标记核验但没有 reviewer`);
  }
}
if (signDictionary.some((item) => item.actionDescription?.includes('“”'))) {
  warns.push('日常手语词库含有图形符号疑似丢失的原文，请核对对应词条备注');
}
if (!signDictionaryFile.source?.name || !signDictionaryFile.source?.url) {
  errors.push('daily-50.json 缺少词典来源信息');
}
if (signDictionaryFile.note && !signDictionaryFile.note.includes(`${dictionaryKinds.get('composed') ?? 0} 条为词条拼合`)) {
  errors.push('daily-50.json 来源说明中的拼合词数量与实际数据不一致');
}

// ---------- 扩充词库 core.json ----------
const coreFile = readJson('data/sign-dictionary/core.json', { items: [] });
const coreItems = coreFile.items ?? [];
const coreGlosses = new Set();
const coreCategories = new Set();
const VALID_CATEGORIES = new Set([
  'hospital', 'campus', 'time', 'people', 'food',
  'shopping', 'transport', 'admin', 'emotion', 'verbs',
]);

for (const item of coreItems) {
  if (!item.gloss) {
    errors.push('core.json 存在空词条');
    continue;
  }
  if (coreGlosses.has(item.gloss)) errors.push(`core.json 词条重复：${item.gloss}`);
  coreGlosses.add(item.gloss);
  if (dictionaryGlosses.has(item.gloss)) {
    errors.push(`core.json 与 daily-50.json 词条重复：${item.gloss}（daily-50 优先，core 里应去掉）`);
  }
  if (item.matchType !== 'exact') {
    errors.push(`core.json 只收录精确匹配的词条，「${item.gloss}」为 ${item.matchType}`);
  }
  if (!item.actionDescription?.trim()) {
    errors.push(`core.json 词条「${item.gloss}」缺少动作说明`);
  }
  if (!Array.isArray(item.actionPhases) || item.actionPhases.length === 0) {
    errors.push(`core.json 词条「${item.gloss}」缺少 actionPhases`);
  }
  if (!VALID_CATEGORIES.has(item.category)) {
    errors.push(`core.json 词条「${item.gloss}」场景分类非法：${item.category}`);
  } else {
    coreCategories.add(item.category);
  }
  if (item.imagePath) {
    validateDictionaryImage(item.imagePath, item.gloss);
  } else {
    warns.push(`core.json 词条「${item.gloss}」没有配图`);
  }
  if (item.signerVerified === true) {
    errors.push(`core.json 词条「${item.gloss}」不应标为已核验（自动采集）`);
  }
}

if (coreItems.length > 0 && !coreFile.source?.name) {
  errors.push('core.json 缺少词典来源信息');
}

for (const a of assets) {
  if (!a.id) errors.push('assets.json 存在空 id');
  if (assetIds.has(a.id)) errors.push(`素材 id 重复：${a.id}`);
  assetIds.add(a.id);
  if (assetByGloss.has(a.gloss)) warns.push(`「${a.gloss}」有多个素材，取第一个`);
  assetByGloss.add(a.gloss);
  if (!['video', 'gif', 'placeholder'].includes(a.mediaType))
    errors.push(`素材 ${a.id} mediaType 非法：${a.mediaType}`);
  if (a.mediaType !== 'placeholder' && !a.path)
    errors.push(`素材 ${a.id} 是 ${a.mediaType} 但没有 path`);
  if (a.verified && a.mediaType === 'placeholder')
    errors.push(`素材 ${a.id} 是占位卡却标为已核验，这是不允许的`);
}

for (const g of glosses) {
  if (g.assetId && !assetIds.has(g.assetId)) errors.push(`「${g.gloss}」引用了不存在的素材 ${g.assetId}`);
  if (!g.assetId) warns.push(`「${g.gloss}」没有绑定素材，反向表达会缺失`);
}

const sceneFiles = ['hospital', 'campus', 'greeting'];
for (const scene of sceneFiles) {
  const f = readJson(`data/scene-knowledge/${scene}.json`, { items: [] });
  const seen = new Set();
  for (const k of f.items ?? []) {
    if (seen.has(k.id)) errors.push(`${scene} 知识 id 重复：${k.id}`);
    seen.add(k.id);
    if (!k.tags?.length) warns.push(`${scene}/${k.id} 没有 tags，检索不到`);
    if (!k.source) errors.push(`${scene}/${k.id} 缺少 source，不可追溯`);
  }
}

const demo = readJson('data/demo/scripts.json', { scripts: [] });
for (const s of demo.scripts ?? []) {
  if (!s.expect) errors.push(`演示 ${s.id} 缺少 expect`);
  if (s.kind === 'sign' && !s.recognition) errors.push(`演示 ${s.id} 缺少 recognition`);
  if (s.kind === 'text' && !s.text) errors.push(`演示 ${s.id} 缺少 text`);
  if (s.recognition?.source && s.recognition.source !== 'demo' && s.recognition.source !== 'mediapipe_classifier')
    warns.push(`演示 ${s.id} 的 source=${s.recognition.source}，请确认不是伪装成实时识别`);
}

console.log(`Gloss ${glosses.length} 条 / 日常词库 ${signDictionary.length} 条（词典原条目 ${dictionaryKinds.get('exact') ?? 0}、基词释义 ${dictionaryKinds.get('partial') ?? 0}、拼合词 ${dictionaryKinds.get('composed') ?? 0}、备选词条 ${dictionaryKinds.get('candidate_entry') ?? 0}） / 线描图引用 ${dictionaryImagePaths.size} 张 / 素材 ${assets.length} 条 / 演示 ${demo.scripts?.length ?? 0} 条`);
for (const w of warns) console.log(`WARN  ${w}`);
for (const e of errors) console.error(`ERROR ${e}`);

if (errors.length > 0) {
  console.error(`\n数据检查未通过：${errors.length} 个错误`);
  process.exit(1);
}
console.log('\n数据检查通过');
