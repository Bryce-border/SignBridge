import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';

const VIDEO_EXTENSIONS = new Set(['.mp4', '.avi', '.mov', '.mkv', '.webm', '.mpg', '.mpeg']);
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const SPLITS = new Set(['train', 'dev', 'validation', 'test']);

function argumentsFromCli(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    if (key === 'available-only') {
      options[key] = true;
      continue;
    }
    const value = argv[index + 1];
    if (!value || value.startsWith('--')) throw new Error(`缺少参数值：${arg}`);
    options[key] = value;
    index += 1;
  }
  return options;
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n') {
      row.push(cell.replace(/\r$/, ''));
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }

  row.push(cell.replace(/\r$/, ''));
  if (row.some((value) => value.trim())) rows.push(row);
  if (quoted) throw new Error('CSV 存在未闭合的引号');
  if (rows[0]?.[0]?.startsWith('\uFEFF')) rows[0][0] = rows[0][0].slice(1);
  return rows;
}

function headerIndex(header, names, required = true) {
  const normalized = header.map((value) => value.trim().toLowerCase());
  const index = normalized.findIndex((value) => names.includes(value));
  if (index < 0 && required) throw new Error(`CSV 缺少列：${names[0]}`);
  return index;
}

function readAnnotations(csvPath, defaultSplit) {
  const rows = parseCsv(readFileSync(csvPath, 'utf8'));
  if (rows.length < 2) throw new Error(`标注文件没有数据行：${csvPath}`);
  const header = rows[0];
  const indexes = {
    sampleId: headerIndex(header, ['number', 'sample_id', 'id', 'video_id']),
    signer: headerIndex(header, ['translator', 'signer', 'signer_id', 'person_id']),
    sentence: headerIndex(header, ['chinese sentences', 'sentence', 'text', 'translation'], false),
    glosses: headerIndex(header, ['gloss', 'glosses', 'label', 'labels']),
    split: headerIndex(header, ['split', 'subset'], false),
    video: headerIndex(header, ['video', 'video_path', 'path', 'file'], false),
  };

  return rows.slice(1).map((values, index) => {
    const field = (column) => column < 0 ? '' : (values[column] ?? '').trim();
    const splitValue = field(indexes.split).toLowerCase() || defaultSplit;
    if (!splitValue || !SPLITS.has(splitValue)) {
      throw new Error(`标注第 ${index + 2} 行的 split 无效：${splitValue || '未填写'}`);
    }
    const glossText = field(indexes.glosses);
    const glosses = glossText.split(/[\s/|，,;；]+/u)
      .filter((token) => token && !/^\p{P}+$/u.test(token));
    if (glosses.length === 0) throw new Error(`标注第 ${index + 2} 行没有 gloss`);

    return {
      sampleId: field(indexes.sampleId),
      signerId: field(indexes.signer),
      split: splitValue === 'validation' ? 'dev' : splitValue,
      sentence: field(indexes.sentence),
      glosses,
      declaredVideo: field(indexes.video),
      row: index + 2,
    };
  });
}

function listFiles(directory) {
  const files = [];
  if (!existsSync(directory)) return files;
  const pending = [directory];
  while (pending.length) {
    const current = pending.pop();
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = resolve(current, entry.name);
      if (entry.isDirectory()) pending.push(path);
      else if (VIDEO_EXTENSIONS.has(extname(entry.name).toLowerCase())) files.push(path);
    }
  }
  return files;
}

function isInside(parent, child) {
  const fromParent = relative(parent, child);
  return fromParent !== '..' && !fromParent.startsWith(`..${sep}`) && !isAbsolute(fromParent);
}

function fileOrFrameDirectory(path) {
  if (!existsSync(path)) return null;
  if (statSync(path).isFile()) return VIDEO_EXTENSIONS.has(extname(path).toLowerCase())
    ? { path, mediaType: 'video' } : null;
  if (!statSync(path).isDirectory()) return null;
  const images = readdirSync(path).filter((name) => IMAGE_EXTENSIONS.has(extname(name).toLowerCase()));
  return images.length ? { path, mediaType: 'frames' } : null;
}

function findMedia(row, root, videoRoot, videoIndex) {
  if (row.declaredVideo) {
    const declared = resolve(root, row.declaredVideo);
    if (!isInside(root, declared)) throw new Error(`视频路径越界：${row.declaredVideo}`);
    const direct = fileOrFrameDirectory(declared);
    if (direct) return direct;
  }

  const folder = resolve(videoRoot, row.split, row.signerId);
  const names = [row.sampleId, `${row.sampleId}.mp4`, `${row.sampleId}.avi`, `${row.sampleId}.mov`, `${row.sampleId}.mkv`];
  for (const name of names) {
    const target = resolve(folder, name);
    if (!isInside(videoRoot, target)) throw new Error('样本路径超出视频目录');
    const found = fileOrFrameDirectory(target);
    if (found) return found;
  }

  const matching = videoIndex.find((path) => {
    const splitPath = relative(videoRoot, path).split(sep);
    const file = basename(path, extname(path));
    return splitPath[0]?.toLowerCase() === row.split.toLowerCase()
      && splitPath[1]?.toLowerCase() === row.signerId.toLowerCase()
      && (file === row.sampleId || file.startsWith(`${row.sampleId}-`));
  });
  return matching ? { path: matching, mediaType: 'video' } : null;
}

function atomicWrite(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, content, 'utf8');
  renameSync(temporary, path);
}

function main() {
  const options = argumentsFromCli(process.argv.slice(2));
  const root = resolve(options.root ?? process.env.CSL_DATASET_DIR ?? 'CSL数据集/CE-CSL');
  const videoRoot = resolve(options['video-root'] ?? resolve(root, 'video'));
  const output = resolve(options.output ?? 'var/csl/manifest.jsonl');
  const annotations = options.annotations
    ? [resolve(options.annotations)]
    : ['train.csv', 'dev.csv', 'test.csv']
        .map((name) => resolve(root, name))
        .filter(existsSync);

  if (annotations.length === 0) {
    throw new Error(`没有找到标注 CSV。请检查 ${root} 或用 --annotations 指定文件。`);
  }

  const rows = annotations.flatMap((path) => {
    const split = basename(path, extname(path)).toLowerCase();
    const defaultSplit = split === 'validation' ? 'dev' : split;
    return readAnnotations(path, defaultSplit);
  });
  const videoIndex = listFiles(videoRoot);
  const records = [];
  const missing = [];

  for (const row of rows) {
    if (!row.sampleId || !row.signerId) {
      throw new Error(`标注第 ${row.row} 行缺少样本编号或 signer id`);
    }
    const media = findMedia(row, root, videoRoot, videoIndex);
    if (!media) {
      missing.push(`${row.split}/${row.signerId}/${row.sampleId}`);
      continue;
    }
    records.push({
      dataset: basename(root),
      sampleId: row.sampleId,
      split: row.split,
      signerId: row.signerId,
      mediaType: media.mediaType,
      video: relative(root, media.path).split(sep).join('/'),
      sentence: row.sentence,
      glosses: row.glosses,
    });
  }

  if (missing.length && !options['available-only']) {
    throw new Error(
      `找到 ${rows.length} 条标注，但 ${missing.length} 条没有对应视频或帧目录。` +
      ` 示例：${missing.slice(0, 5).join('、')}。视频目录应与 split/signer/sampleId 对应。`,
    );
  }
  if (!records.length) throw new Error('没有生成任何样本索引');

  records.sort((left, right) => left.split.localeCompare(right.split)
    || left.signerId.localeCompare(right.signerId)
    || left.sampleId.localeCompare(right.sampleId));
  const counts = Object.fromEntries([...SPLITS].map((split) => [
    split,
    records.filter((record) => record.split === split).length,
  ]).filter(([, count]) => count > 0));
  const labels = [...new Set(records.flatMap((record) => record.glosses))].sort();
  const manifest = records.map((record) => JSON.stringify(record)).join('\n') + '\n';
  atomicWrite(output, manifest);
  atomicWrite(output.replace(/\.jsonl?$/i, '.summary.json'), JSON.stringify({
    dataset: basename(root),
    createdAt: new Date().toISOString(),
    samples: records.length,
    annotations: rows.length,
    missingMedia: missing.length,
    splits: counts,
    signers: [...new Set(records.map((record) => record.signerId))].length,
    labels: labels.length,
    vocabulary: labels,
  }, null, 2));

  console.log(`已索引 ${records.length} 个样本，词汇 ${labels.length} 个`);
  if (missing.length) console.log(`仅使用本地已有视频，另有 ${missing.length} 条标注缺少媒体。`);
  console.log(`划分：${Object.entries(counts).map(([split, count]) => `${split} ${count}`).join('，')}`);
  console.log(`清单：${relative(process.cwd(), output)}`);
  console.log('原始视频仅登记路径，没有复制、转码或上传。');
}

try {
  main();
} catch (error) {
  console.error((error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
}
