import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { buildPractice, isSupplementList, lessonScenes, scoreRecognition, sequenceScore, surfaceSupplement } from '../src/learning/curriculum';

const dictionaryDir = new URL('../../../data/sign-dictionary/', import.meta.url);
const dictionary: { items: Array<{ gloss: string; imagePath?: string; composedFrom?: Array<{ imagePath: string }> }> } =
  JSON.parse(readFileSync(new URL('daily-50.json', dictionaryDir), 'utf8'));
const supplements: unknown = JSON.parse(readFileSync(new URL('../public/learning/supplement.json', import.meta.url), 'utf8'));

test('每个示例词、句子所用词和对应分步图片都能在现有资料中找到', () => {
  for (const scene of lessonScenes) {
    for (const word of scene.words) {
      const entry = dictionary.items.find((item) => item.gloss === word);
      assert.ok(entry, word);
      const paths = entry.composedFrom?.map((part) => part.imagePath) ?? [entry.imagePath];
      for (const path of paths) assert.ok(path && existsSync(new URL(path, dictionaryDir)), word);
    }
    for (const sentence of scene.sentences) {
      assert.ok(sentence.words.every((word) => scene.words.includes(word)), sentence.text);
    }
  }
});

test('缺词图时保持句子练习可用，排列选项保留重复词', () => {
  const scene = { id: 'example', title: '练习', words: ['你', '谢谢'], sentences: [{ text: '重复词测试', words: ['你', '谢谢', '你'] }] };
  const questions = buildPractice(scene, []);
  assert.equal(questions.length, 1);
  assert.equal(questions[0].kind, 'sentence');
  assert.deepEqual(questions[0].options.slice().sort(), ['你', '你', '谢谢'].sort());
  const ready = scene.words.map((gloss) => ({ gloss, description: '动作说明', pictures: [{ src: gloss, label: gloss }], source: '测试', cameraAvailable: true }));
  const pictureQuestions = buildPractice(scene, ready).filter((question) => question.kind === 'word');
  assert.equal(pictureQuestions.length, 2);
  for (const question of pictureQuestions) {
    assert.ok(question.options.includes(question.expected[0]));
    assert.equal(new Set(question.options).size, 2);
  }
});

test('摄像头置信不足、空结果或库外词不计分，词序评分保留插入、漏识和重复', () => {
  const match = { status: 'success', recognizedSequence: [{ gloss: '你们' }], unmatchedGlosses: [] };
  assert.equal(scoreRecognition(['你们'], match), 100);
  assert.equal(scoreRecognition(['你'], match), 0);
  for (const status of ['unavailable', 'uncertain']) assert.equal(scoreRecognition(['你们'], { ...match, status }), null);
  assert.equal(scoreRecognition(['你们'], { ...match, unmatchedGlosses: ['未知'] }), null);
  assert.equal(scoreRecognition(['你们'], { ...match, recognizedSequence: [] }), null);
  assert.equal(sequenceScore(['我', '爱', '你'], ['我', '你']), 67);
  assert.equal(sequenceScore(['你', '你'], ['你']), 50);
  assert.equal(sequenceScore(['我'], ['我', '我']), 50);
  assert.equal(sequenceScore(['我', '你'], ['你', '我']), 0);
});

test('跟练对完整的组成动作序列按同一目标计分，漏掉或交换步骤仍扣分', () => {
  const target = ['我', '想要', '喝水'];
  const steps = ['我', '想', '要', '喝', '水'];
  const result = (actual: string[]) => ({
    status: 'success', unmatchedGlosses: [], recognizedSequence: actual.map(gloss => ({
      gloss, dictionaryAction: { matchType: gloss === '我' ? 'exact' : 'component', composedFrom: null },
    })),
  });
  assert.equal(scoreRecognition(target, result(steps), steps), 100);
  assert.equal(scoreRecognition(target, result(['我', '想', '要', '喝']), steps), 80);
  assert.ok(scoreRecognition(target, result(['我', '要', '想', '喝', '水']), steps)! < 100);
});

test('可编辑清单连接到现有场景，补充说明和出处后可用于学习，图片仅从指定目录取', () => {
  assert.ok(isSupplementList(supplements));
  for (const item of supplements) assert.ok(lessonScenes.some((scene) => scene.id === item.scene));
  const blank = { scene: 'meal', gloss: '示例', actionDescription: '', source: '', imageFile: 'example.png' };
  assert.equal(surfaceSupplement(blank), null);
  const ready = surfaceSupplement({ ...blank, actionDescription: '演示动作', source: '资料页' });
  assert.equal(ready?.pictures[0].src, '/learning/images/example.png');
  assert.equal(ready?.cameraAvailable, false);
  assert.equal(isSupplementList([{ ...blank, imageFile: '../other.jpg' }]), false);
});
