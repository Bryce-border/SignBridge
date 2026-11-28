import { existsSync, readFileSync, writeFileSync } from 'node:fs';

function argumentsFromCli(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith('--')) continue;
    const value = argv[index + 1];
    if (!value || value.startsWith('--')) throw new Error(`缺少参数值：${arg}`);
    options[arg.slice(2)] = value;
    index += 1;
  }
  return options;
}

function readJsonLines(path) {
  const text = readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
  return text.split(/\r?\n/).filter(Boolean).map((line, index) => {
    try {
      return JSON.parse(line);
    } catch {
      throw new Error(`${path} 第 ${index + 1} 行不是合法 JSON`);
    }
  });
}

// 与 TFNet 作者的 PreWords 规则一致：去括号注释、去词尾编号、纯数字去前导零、逗号问号全角。
function normalizeGloss(word) {
  let result = String(word).replace(/[(（\[{][^)）\]}]*[)）\]}]?/gu, '');
  if (!result) return '';
  if (/\d$/u.test(result) && !/^\d/u.test(result)) result = result.slice(0, -1);
  if (/^\d+$/u.test(result)) result = String(Number(result));
  return result.replace(/^,/u, '，').replace(/^\?/u, '？');
}

function tokens(value) {
  const raw = Array.isArray(value) ? value.map(String)
    : typeof value === 'string' ? value.trim().split(/\s+/u) : [];
  return raw.map(normalizeGloss).filter(Boolean);
}

function wordErrorCounts(reference, hypothesis) {
  const rows = reference.length + 1;
  const columns = hypothesis.length + 1;
  const costs = Array.from({ length: rows }, () => Array(columns).fill(0));
  const operations = Array.from({ length: rows }, () => Array(columns).fill(''));

  for (let row = 1; row < rows; row += 1) {
    costs[row][0] = row;
    operations[row][0] = 'delete';
  }
  for (let column = 1; column < columns; column += 1) {
    costs[0][column] = column;
    operations[0][column] = 'insert';
  }

  for (let row = 1; row < rows; row += 1) {
    for (let column = 1; column < columns; column += 1) {
      if (reference[row - 1] === hypothesis[column - 1]) {
        costs[row][column] = costs[row - 1][column - 1];
        operations[row][column] = 'match';
      } else {
        const substitution = costs[row - 1][column - 1] + 1;
        const deletion = costs[row - 1][column] + 1;
        const insertion = costs[row][column - 1] + 1;
        const minimum = Math.min(substitution, deletion, insertion);
        costs[row][column] = minimum;
        operations[row][column] = minimum === substitution ? 'substitute'
          : minimum === deletion ? 'delete' : 'insert';
      }
    }
  }

  const counts = { substitutions: 0, deletions: 0, insertions: 0 };
  let row = reference.length;
  let column = hypothesis.length;
  while (row > 0 || column > 0) {
    const operation = operations[row][column];
    if (operation === 'match') {
      row -= 1;
      column -= 1;
    } else if (operation === 'substitute') {
      counts.substitutions += 1;
      row -= 1;
      column -= 1;
    } else if (operation === 'delete') {
      counts.deletions += 1;
      row -= 1;
    } else {
      counts.insertions += 1;
      column -= 1;
    }
  }
  return counts;
}

function main() {
  const options = argumentsFromCli(process.argv.slice(2));
  const manifestPath = options.manifest ?? 'var/csl/manifest.jsonl';
  const predictionsPath = options.predictions ?? 'var/csl/predictions.jsonl';
  const split = options.split ?? 'test';
  if (!existsSync(manifestPath)) throw new Error(`找不到数据清单：${manifestPath}`);
  if (!existsSync(predictionsPath)) throw new Error(`找不到预测文件：${predictionsPath}`);

  const manifest = readJsonLines(manifestPath).filter((sample) => sample.split === split);
  const predictions = new Map(readJsonLines(predictionsPath).map((prediction) => [
    String(prediction.sampleId), tokens(prediction.glosses ?? prediction.prediction),
  ]));
  if (manifest.length === 0) throw new Error(`清单中没有 ${split} 划分样本`);

  const totals = { substitutions: 0, deletions: 0, insertions: 0, referenceWords: 0 };
  let covered = 0;
  for (const sample of manifest) {
    const reference = tokens(sample.glosses);
    const hypothesis = predictions.get(String(sample.sampleId));
    if (hypothesis) covered += 1;
    const counts = wordErrorCounts(reference, hypothesis ?? []);
    totals.substitutions += counts.substitutions;
    totals.deletions += counts.deletions;
    totals.insertions += counts.insertions;
    totals.referenceWords += reference.length;
  }

  const output = {
    split,
    samples: manifest.length,
    predictions: covered,
    coverage: Number((covered / manifest.length).toFixed(4)),
    referenceWords: totals.referenceWords,
    substitutions: totals.substitutions,
    deletions: totals.deletions,
    insertions: totals.insertions,
    wer: totals.referenceWords
      ? Number(((totals.substitutions + totals.deletions + totals.insertions) / totals.referenceWords).toFixed(4))
      : null,
  };
  const serialized = `${JSON.stringify(output, null, 2)}\n`;
  if (options.output) writeFileSync(options.output, serialized, 'utf8');
  process.stdout.write(serialized);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
