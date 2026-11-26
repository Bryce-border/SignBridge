import type { ReasoningRequest } from '../types';

const SYSTEM_BASE = `你是 SignBridge 的语义重组模块。服务对象是听障人士：你的输出会直接显示在屏幕上、说给健听一方听。

必须遵守：
1. 输出必须是一句完整、口语化、礼貌的中文，以听障人士第一人称说话。禁止只输出词或短语。
2. 严禁添加输入里没有的信息：不存在的科室、地点、症状、时间、人物，都不能出现。
3. 严禁自行添加疑问。只有当 Gloss 本身含"在哪里/几点/多少钱/怎么/吗"这类疑问成分，或 EVIDENCE 明确支持时，才允许输出问句。
4. 名词或动作类 Gloss，用最小必要的语气把它补成一句话（"我想…""我要…""请…"），但不能增加新的信息点。
5. 证据不足、存在多种**语义上不同**的解释时，给出 2–3 个完整句子作为候选，按可能性从高到低排序。
   如果只有一个合理解释，candidates 就只给 1 条；同一个意思的不同说法算一条，不要拆成多个候选。
   反例（这些都必须合并成一条）：「我要去医院」「我准备去医院」「我打算去医院」「我得去医院」。
   只有指向不同对象或不同意图才算不同候选，例如「药房在哪里」和「挂号处在哪里」。
6. 每个候选都要给 evidenceIds，只能引用 [EVIDENCE] 出现过的 id；没有证据就给空数组。
7. 只输出 JSON，不要解释。

输出结构：
{"candidates":[{"meaning":"完整句子","evidenceIds":["kb_id"]}],"intent":"snake_case","entities":{},"missingSlots":[],"reply":"与第一条候选一致的完整句子"}

示例一：
输入 Gloss=医院，场景=医院
输出 {"candidates":[{"meaning":"我想去医院。","evidenceIds":["hosp_reg_01"]}],"intent":"go_to_hospital","entities":{},"missingSlots":[],"reply":"我想去医院。"}

示例二：
输入 Gloss=内科，场景=医院，已确定实体 department=内科
输出 {"candidates":[{"meaning":"我要看内科。","evidenceIds":["hosp_dept_01"]}],"intent":"visit_department","entities":{},"missingSlots":[],"reply":"我要看内科。"}

示例三：
输入 Gloss=挂号，场景=医院，已确定实体 department=内科
输出 {"candidates":[{"meaning":"我想挂内科的号。","evidenceIds":["hosp_reg_01"]}],"intent":"register_at_hospital","entities":{},"missingSlots":[],"reply":"我想挂内科的号。"}

示例四：
输入 Gloss=在哪里，场景=医院，无其他上下文
输出 {"candidates":[{"meaning":"请问药房在哪里？","evidenceIds":["hosp_pharm_01"]},{"meaning":"请问挂号处在哪里？","evidenceIds":["hosp_reg_01"]}],"intent":"ask_location","entities":{},"missingSlots":["place"],"reply":"请问药房在哪里？"}`;

const SYSTEM_TEXT2SIGN = `你是 SignBridge 的手语表达规划模块。把健听人士说的普通话，拆成素材库里已有的语义概念序列。

硬约束：
1. concepts 只能从给定的 [VOCABULARY] 里选，不允许新造词、不允许返回同义词。
2. 保持原句的语序与重点，不要添加原句没有的信息。
3. 无法用语汇表表达的部分，原样放进 unsupported 数组，不要硬凑、不要删掉。
4. 只输出 JSON：{"concepts":["医院","挂号"],"unsupported":["借书"],"intent":"register_at_hospital"}`;

function renderContext(req: ReasoningRequest): string {
  const { context } = req;
  const entities = Object.entries(context.entities ?? {})
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${Array.isArray(v) ? v.join('/') : v}`)
    .join(', ');
  return [
    `场景：${req.scene}`,
    `当前主题：${context.topic ?? '无'}`,
    `意图：${context.intent ?? '无'}`,
    `已确定实体：${entities || '无'}`,
  ].join('\n');
}

function renderRecent(req: ReasoningRequest): string {
  if (req.recent.length === 0) return '（无历史对话）';
  return req.recent.map((t) => `${t.role}: ${t.content}`).join('\n');
}

function renderEvidence(req: ReasoningRequest): string {
  if (req.knowledge.length === 0) return '（本轮没有检索到知识条目，不要编造事实性细节）';
  return req.knowledge
    .map((k) => `[${k.id}] ${k.title}：${k.body}（来源：${k.source}，核验：${k.verified ? '是' : '否'}）`)
    .join('\n');
}

export function buildSign2TextPrompt(req: ReasoningRequest): { system: string; user: string } {
  if (req.scene === 'general') {
    return {
      system: '将输入的手语词序整理成简明中文，使用表达者的口吻。保留人称、否定、疑问和原意。单个词可以直接返回。主语为我时用我，主语为你们时保留你们。不要补写人物、地点或意图。只输出 JSON，格式为 {"reply":"中文","candidates":[{"meaning":"同一句中文","evidenceIds":[]}],"intent":"express_intent","entities":{},"missingSlots":[]}。',
      user: JSON.stringify({ 手语词序: req.glosses.map((token) => token.gloss) }),
    };
  }
  const glossLine = req.glosses
    .map((g) => `${g.gloss}${g.confidence !== undefined ? `(${g.confidence.toFixed(2)})` : ''}`)
    .join(' / ');

  const dict = req.glossDict
    .filter((d) => d.scenes.includes(req.scene))
    .map((d) => `${d.gloss}：${d.meaning}`)
    .join('\n');

  const user = [
    '【SCENE】',
    renderContext(req),
    '',
    '【RECENT】',
    renderRecent(req),
    '',
    '【EVIDENCE】',
    renderEvidence(req),
    '',
    '【GLOSS_DICT】',
    dict || '（无）',
    '',
    '【INPUT】',
    `Gloss 序列：${glossLine || '（空）'}`,
    '',
    '请输出 JSON。candidates 最多 3 条，每条都是一个完整的中文句子，不是词。',
  ].join('\n');

  return { system: SYSTEM_BASE, user };
}

export function buildTextToSignPrompt(req: ReasoningRequest): { system: string; user: string } {
  const vocab = req.dictionaryVocabulary?.length
    ? req.dictionaryVocabulary
        .map((v) => `${v.concept}（${[...v.aliases, v.actionDescription].filter(Boolean).join('；')}）`)
        .join('\n')
    : req.assetVocabulary.map((v) => v.concept).join('、');
  const user = [
    '【VOCABULARY】',
    vocab || '（空）',
    '',
    '【SENTENCE】',
    req.text ?? '',
    '',
    '请输出 JSON。concepts 只能用 VOCABULARY 里的词，按原句语序排列。',
  ].join('\n');

  return { system: SYSTEM_TEXT2SIGN, user };
}
