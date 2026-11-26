import { z } from 'zod';
import type { SignDictionaryRecord } from '@signbridge/agent-service';

// 只记录画面线索。由模型报告，不能当作独立的人工标注。
const cuesSchema = z.object({
  hand: z.enum(['拇小指', '食指', '平掌', '其他', '看不清']),
  motion: z.enum(['由内向外移动', '指向对方', '其他', '看不清']),
  ending: z.enum(['单动作结束', '接好', '接半圈', '其他', '看不清']),
});

export function hasMatchingCues(gloss: string, observed: unknown): boolean {
  if (gloss !== '去' && gloss !== '你' && gloss !== '你好') return true;
  const result = cuesSchema.safeParse(observed);
  if (!result.success) return false;
  const { hand, motion, ending } = result.data;
  if (gloss === '去') return hand === '拇小指' && motion === '由内向外移动';
  const pointsToPerson = (hand === '食指' || hand === '平掌') && motion === '指向对方';
  return pointsToPerson && ending === (gloss === '你好' ? '接好' : '单动作结束');
}

export function buildGesturePrompt(dictionary: SignDictionaryRecord[], preview: boolean): string {
  const vocabulary = dictionary.map(entry => {
    const phases = entry.actionPhases.join('；') || entry.actionDescription || '暂无动作描述';
    const parts = entry.composedFrom?.map(part => part.gloss).join('→');
    const distinction = entry.distinguishingPhaseStart
      ? `；与「${entry.sharedPrefixWith}」共用开头，第${entry.distinguishingPhaseStart}阶段区分` : '';
    return `- ${entry.gloss}${entry.aliases.length ? '（别名：' + entry.aliases.join('、') + '）' : ''}：${phases}${parts ? '；本库按顺序拼合：' + parts : ''}${distinction}`;
  }).join('\n');

  return [
    '按帧的时间顺序观察中国手语。逐段比对词表中的手形、指向、轨迹及后续动作，按出现顺序输出完整匹配的词。方向以手语者身体为参照。',
    '「去」需看到拇指和小指伸出、指尖朝外、手从身体内侧向外移动。「你」需看到食指（或平掌）指向对方。只见手向镜头前伸、手指被遮挡，都不足以区分。指自己的手势按「我」的词条比对。',
    '「你好」在本库由「你→好」拼合，需先指向对方、再见伸拇指的「好」。原先伸着的拇指不算第二个动作。「你们」要看到「你」后横掌转半圈。共享的起手只记一次，避免按问候语习惯补词。',
    preview ? '当前是进行中的预览。片尾的指向若还不能确定是否会接后续动作，暂不输出该词。'
      : '这是提交的片段。对已完整表达且结束的单次指向可以输出「你」，片尾遮挡、疑似截断时保留未确认。',
    '只使用词表。整段只有静止插图或动作无法确认时，返回空 sequence。多义词可以给低置信度及备选。',
    '只返回 JSON：{"sequence":[{"gloss":"词条名","confidence":0.8,"alternatives":[]}]}。confidence 是 0 到 1 的数字。',
    '若 gloss 为「去」「你」「你好」或其别名，在该词对象附加 cues。hand、motion 描述初始手形和轨迹，ending 描述该词的结尾。严格选择下列值，无法辨认选「看不清」。',
    'hand：拇小指／食指／平掌／其他／看不清。motion：由内向外移动／指向对方／其他／看不清。ending：单动作结束／接好／接半圈／其他／看不清。',
    '词表：', vocabulary,
  ].join('\n');
}
