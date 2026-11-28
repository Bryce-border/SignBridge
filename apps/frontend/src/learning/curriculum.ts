export interface LessonSentence {
  text: string;
  words: string[];
}

export interface LessonScene {
  id: string;
  title: string;
  words: string[];
  sentences: LessonSentence[];
}

export const lessonScenes: LessonScene[] = [
  {
    id: 'meeting',
    title: '见面交流',
    words: ['你', '你们', '我', '朋友', '谢谢', '再见'],
    sentences: [
      { text: '谢谢你们。', words: ['谢谢', '你们'] },
      { text: '再见，朋友。', words: ['再见', '朋友'] },
    ],
  },
  {
    id: 'meal',
    title: '一起吃饭',
    words: ['喝水', '我', '想要', '请', '吃饭', '喜欢'],
    sentences: [
      { text: '我想要喝水。', words: ['我', '想要', '喝水'] },
      { text: '请吃饭。', words: ['请', '吃饭'] },
    ],
  },
  {
    id: 'travel',
    title: '出门办事',
    words: ['学校', '明天', '我', '去', '医院', '家'],
    sentences: [
      { text: '明天我去学校。', words: ['明天', '我', '去', '学校'] },
      { text: '我去医院。', words: ['我', '去', '医院'] },
    ],
  },
];

export interface LearningWord {
  gloss: string;
  components?: string[];
  description: string;
  pictures: Array<{ src: string; label: string }>;
  source: string;
  cameraAvailable: boolean;
}

export interface Supplement {
  scene: string;
  gloss: string;
  actionDescription: string;
  imageFile: string;
  source: string;
}

export function isSupplementList(data: unknown): data is Supplement[] {
  return Array.isArray(data) && data.every((item) =>
    item && ['scene', 'gloss', 'actionDescription', 'imageFile', 'source'].every(
      (key) => typeof item[key] === 'string',
    ) && /^[\w.-]+\.(jpg|jpeg|png|webp)$/i.test(item.imageFile),
  );
}

export function surfaceSupplement(item: Supplement): LearningWord | null {
  if (!item.actionDescription.trim() || !item.source.trim()) return null;
  return {
    gloss: item.gloss,
    description: item.actionDescription,
    pictures: [{ label: item.gloss, src: '/learning/images/' + encodeURIComponent(item.imageFile) }],
    source: item.source,
    cameraAvailable: false,
  };
}

// 一个词的漏识、多识或替换各计一次，重复词保留各自的位置。
export function sequenceScore(target: string[], actual: string[]): number {
  if (!target.length || !actual.length) return 0;
  let previous = Array.from({ length: actual.length + 1 }, (_, index) => index);
  for (const [index, word] of target.entries()) {
    const row = [index + 1];
    for (const [j, answer] of actual.entries()) {
      row.push(Math.min(row[j] + 1, previous[j + 1] + 1, previous[j] + Number(word !== answer)));
    }
    previous = row;
  }
  return Math.round(100 * (1 - previous[actual.length] / Math.max(target.length, actual.length)));
}

export function scoreRecognition(
  target: string[],
  result: { status: string; recognizedSequence: Array<{
    gloss: string; dictionaryAction?: { matchType: string | null; composedFrom: Array<{ gloss: string }> | null };
  }>; unmatchedGlosses: string[] },
  expectedSteps?: string[],
): number | null {
  if (result.status !== 'success' || !result.recognizedSequence.length || result.unmatchedGlosses.length) return null;
  if (expectedSteps && result.recognizedSequence.some(word => word.dictionaryAction?.matchType === 'component')) {
    const steps = result.recognizedSequence.flatMap(word => {
      const parts = word.dictionaryAction?.composedFrom;
      return parts?.length ? parts.map(part => part.gloss) : [word.gloss];
    });
    return sequenceScore(expectedSteps, steps);
  }
  return sequenceScore(target, result.recognizedSequence.map((word) => word.gloss));
}

export function shuffle<T>(items: T[]): T[] {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export interface PracticeQuestion {
  kind: 'word' | 'sentence';
  prompt: string;
  expected: string[];
  options: string[];
  pictures: LearningWord['pictures'];
}

export function buildPractice(scene: LessonScene, words: LearningWord[]): PracticeQuestion[] {
  const pictured = words.filter((entry) => entry.pictures.length > 0);
  const questions: PracticeQuestion[] = [];
  if (pictured.length >= 2) {
    for (const entry of shuffle(pictured).slice(0, 2)) {
      const distractors = shuffle(pictured.filter((word) => word.gloss !== entry.gloss)).slice(0, 3);
      questions.push({
        kind: 'word', prompt: '图中的动作表示哪个词？', expected: [entry.gloss],
        options: shuffle([entry.gloss, ...distractors.map((word) => word.gloss)]),
        pictures: entry.pictures,
      });
    }
  }
  for (const sentence of scene.sentences) {
    questions.push({
      kind: 'sentence', prompt: sentence.text, expected: sentence.words,
      options: shuffle(sentence.words), pictures: [],
    });
  }
  return questions;
}
