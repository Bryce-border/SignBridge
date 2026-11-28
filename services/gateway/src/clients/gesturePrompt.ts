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

const greetingEvidence = z.object({
  startClear: z.boolean(),
  point: z.number().int().positive().nullish(),
  arc: z.number().int().positive().nullish(),
  thumb: z.number().int().positive(),
});

/** Frame numbers are one-based indices into this request. Only combine phases from a single observed sign. */
export function greetingFromFrames(observed: unknown, frameCount: number): string | null {
  const parsed = greetingEvidence.safeParse(observed);
  if (!parsed.success) return null;
  const { startClear, point, arc, thumb } = parsed.data;
  if (!startClear || thumb > frameCount) return null;
  if (point == null) return arc == null ? '好' : null;
  if (point >= thumb) return null;
  if (arc == null) return '你好';
  return point < arc && arc < thumb ? '你们好' : null;
}

export function buildGesturePrompt(dictionary: SignDictionaryRecord[], preview: boolean, earlierPoint = false): string {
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
    '遇到末尾伸拇指，请从第一帧回看。指向对方→横掌转半圈→伸拇指是本库拼合的「你们好」；指向→伸拇指是「你好」；没有相关前段的独立伸拇指是「好」。只有指向和半圈时是「你们」。原地保持拇指的多帧算同一个动作。',
    '输出「你们好」或「好」时，在该词内给出 greetingFrames：{"startClear":true,"point":null,"arc":null,"thumb":3}。将示例数值替换成实际帧号（第1张图为1）。point=指向对方，arc=观察到横掌转半圈，thumb=结尾伸拇指。只填同一个连续问候动作的阶段，缺少的阶段用 null。开头遮挡或前段不确定时 startClear=false。中间已表达其他词时不得跨词拼合。',
    ...(earlierPoint ? ['同段较早的预览曾检测到指向。请用本次完整画面独立核对它及半圈、拇指出现的先后；不确定时保留未确认。'] : []),
    preview ? '当前是进行中的预览。片尾的指向若还不能确定是否会接后续动作，暂不输出该词。'
      : '这是提交的片段。对已完整表达且结束的单次指向可以输出「你」，片尾遮挡、疑似截断时保留未确认。',
    '只使用词表。整段只有静止插图或动作无法确认时，只返回 {"sequence":[]}。',
    '词表中按顺序拼合的复合词可整词输出，例如「想要」「喝水」。若只观察到其中已列出的独立动作，可单独输出「想」「要」「喝」「水」等组成词；分步输出时保留观察顺序。同一动作只记一次，别用一个组成词补全整词。',
    '只返回一个 JSON 对象：{"sequence":[{"gloss":"词条名","confidence":0.8,"alternatives":[]}]}。如果有备选，在 alternatives 中列出 {"gloss":"备选词条名","confidence":0.2} 对象。所有 confidence 都是 0 到 1 的数字。',
    '若 gloss 为「去」「你」「你好」或其别名，在该词对象附加 cues。hand、motion 描述初始手形和轨迹，ending 描述该词的结尾。严格选择下列值，无法辨认选「看不清」。',
    'hand：拇小指／食指／平掌／其他／看不清。motion：由内向外移动／指向对方／其他／看不清。ending：单动作结束／接好／接半圈／其他／看不清。',
    '词表：', vocabulary,
  ].join('\n');
}
