import { existsSync, readFileSync, writeFileSync } from 'node:fs';

// 目标词召回与混淆统计：词形规范化和编辑距离对齐与 evaluate.mjs 保持一致。
const DEFAULT_TARGETS = ['你', '你们', '喝', '水', '想', '要', '好', '我'];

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
  const text = readFileSync(path, 'utf8').replace(/^﻿/, '');
  return text.split(/\r?\n/).filter(Boolean).map((line, index) => {
    try {
      return JSON.parse(line);
    } catch {
      throw new Error(`${path} 第 ${index + 1} 行不是合法 JSON`);
    }
  });
}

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

function align(reference, hypothesis) {
  const rows = reference.length + 1;
  const columns = hypothesis.length + 1;
  const cost = Array.from({ length: rows }, (_, row) => Array.from({ length: columns }, (_, column) => (
    row === 0 ? column : column === 0 ? row : 0)));
  for (let row = 1; row < rows; row += 1) {
    for (let column = 1; column < columns; column += 1) {
      const miss = reference[row - 1] === hypothesis[column - 1] ? 0 : 1;
      cost[row][column] = Math.min(
        cost[row - 1][column - 1] + miss, cost[row - 1][column] + 1, cost[row][column - 1] + 1);
    }
  }
  const steps = [];
  let row = reference.length;
  let column = hypothesis.length;
  while (row > 0 || column > 0) {
    const same = row > 0 && column > 0 && reference[row - 1] === hypothesis[column - 1];
    if (row > 0 && column > 0 && cost[row][column] === cost[row - 1][column - 1] + (same ? 0 : 1)) {
      steps.push({ ref: reference[row - 1], hyp: hypothesis[column - 1], op: same ? 'match' : 'substitute' });
      row -= 1;
      column -= 1;
    } else if (row > 0 && cost[row][column] === cost[row - 1][column] + 1) {
      steps.push({ ref: reference[row - 1], hyp: null, op: 'delete' });
      row -= 1;
    } else {
      steps.push({ ref: null, hyp: hypothesis[column - 1], op: 'insert' });
      column -= 1;
    }
  }
  return steps.reverse();
}

function bump(map, key) {
  map[key] = (map[key] ?? 0) + 1;
}

function topEntries(map, limit = 5) {
  return Object.fromEntries(Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, limit));
}

function main() {
  const options = argumentsFromCli(process.argv.slice(2));
  const manifestPath = options.manifest ?? 'var/csl/full/manifest.jsonl';
  const predictionsPath = options.predictions ?? 'var/csl/predictions.jsonl';
  const split = options.split ?? 'dev';
  const targets = options.targets ? options.targets.split(',').map(normalizeGloss) : DEFAULT_TARGETS;
  if (!existsSync(manifestPath)) throw new Error(`找不到数据清单：${manifestPath}`);
  if (!existsSync(predictionsPath)) throw new Error(`找不到预测文件：${predictionsPath}`);

  const manifest = readJsonLines(manifestPath).filter((sample) => sample.split === split);
  const predictions = new Map(readJsonLines(predictionsPath).map((prediction) => [
    String(prediction.sampleId), tokens(prediction.glosses ?? prediction.prediction),
  ]));
  if (manifest.length === 0) throw new Error(`清单中没有 ${split} 划分样本`);

  const stats = Object.fromEntries(targets.map((target) => [target, {
    reference: 0, correct: 0, deleted: 0, falseAlarms: 0, substitutedTo: {}, falseAlarmFrom: {},
  }]));
  let covered = 0;
  for (const sample of manifest) {
    const hypothesis = predictions.get(String(sample.sampleId));
    if (!hypothesis) continue;
    covered += 1;
    for (const step of align(tokens(sample.glosses), hypothesis)) {
      const asReference = stats[step.ref];
      if (asReference) {
        asReference.reference += 1;
        if (step.op === 'match') asReference.correct += 1;
        else if (step.op === 'delete') asReference.deleted += 1;
        else bump(asReference.substitutedTo, step.hyp);
      }
      const asHypothesis = stats[step.hyp];
      if (asHypothesis && step.op !== 'match') {
        asHypothesis.falseAlarms += 1;
        bump(asHypothesis.falseAlarmFrom, step.ref ?? '(插入)');
      }
    }
  }

  const rate = (numerator, denominator) => (denominator ? Number((numerator / denominator).toFixed(4)) : null);
  const words = Object.fromEntries(targets.map((target) => {
    const item = stats[target];
    return [target, {
      reference: item.reference,
      correct: item.correct,
      recall: rate(item.correct, item.reference),
      precision: rate(item.correct, item.correct + item.falseAlarms),
      deleted: item.deleted,
      falseAlarms: item.falseAlarms,
      substitutedTo: topEntries(item.substitutedTo),
      falseAlarmFrom: topEntries(item.falseAlarmFrom),
    }];
  }));
  const output = { split, samples: manifest.length, predictions: covered, words };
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
