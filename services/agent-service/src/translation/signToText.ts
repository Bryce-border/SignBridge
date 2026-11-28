import type {
  Candidate,
  EvidenceRef,
  GlossToken,
  Scene,
  SignToTextRequest,
  SignToTextResponse,
} from '@signbridge/shared';
import { ENTITY_KEYS, SCENE_LABELS, SOURCE_LABELS, modelCall } from '@signbridge/shared';
import type { AgentDeps, AgentDataLookups } from '../types';
import { AgentError } from '../errors';
import { getSession, persistTranslation, recordRecognition } from '../repository';
import { readContext, applyContextDelta } from '../context/contextManager';
import { appendTurn, recentTurns, retrieveMemories } from '../memory/memoryStore';
import { retrieveKnowledge } from '../rag/retriever';
import {
  averageConfidence,
  decideAmbiguity,
  dedupeByMeaning,
  filterCoveredSlots,
  scoreCandidates,
} from '../reasoning/ambiguity';
import { detectUnsupportedEntities } from '../reasoning/hallucinationGuard';
import { newId } from '../util/id';
import { linkVisionTurn, reasonForTurn, recordExecution } from '../execution';
import type { Entities } from '@signbridge/shared';

function mergeGlossSlots(tokens: GlossToken[], lookups: AgentDataLookups): Entities {
  const out: Entities = {};
  for (const t of tokens) {
    const rec = lookups.glossByWord.get(t.gloss);
    if (!rec) continue;
    for (const [key, value] of Object.entries(rec.slots ?? {})) {
      if (!value) continue;
      if (!(ENTITY_KEYS as readonly string[]).includes(key)) continue;
      if (out[key as keyof Entities]) continue;
      out[key as keyof Entities] = value;
    }
  }
  return out;
}

function sanitizeEntities(raw: Entities): Entities {
  const out: Entities = {};
  for (const key of ENTITY_KEYS) {
    const v = raw[key];
    if (v === null || v === undefined) continue;
    if (typeof v === 'string' && v.trim()) out[key] = v.trim();
    if (Array.isArray(v) && v.length > 0) out[key] = v.filter(Boolean);
  }
  return out;
}

function pronouns(text: string): string {
  return (text.match(/我们|你们|他们|她们|我|你|您|他|她/gu) ?? [])
    .map((word) => word.replace('您', '你').replace('她', '他')).join('/');
}

export async function runSignToText(
  deps: AgentDeps,
  lookups: AgentDataLookups,
  req: SignToTextRequest,
): Promise<SignToTextResponse> {
  const traceId = newId('t');
  const emit = (stage: string, message: string, detail?: { count?: number; ids?: string[] }) =>
    deps.emit?.({ sessionId: req.sessionId, traceId, stage, message, at: Date.now(), detail });

  const session = getSession(deps.db, req.sessionId);
  if (!session) throw new AgentError('SESSION_NOT_FOUND');
  const scene = session.scene as Scene;

  const rec = req.recognition;
  if (rec.source === 'qwen_multimodal' && req.visionGroup) linkVisionTurn(deps.db, req.sessionId, req.visionGroup, traceId);
  if (rec.source === 'manual' || rec.source === 'browser_rules' || rec.source === 'mediapipe_classifier' || rec.source === 'demo') {
    recordExecution(deps.db, req.sessionId, traceId, 'call', modelCall('recognition', rec.modelMeta?.modelId ?? SOURCE_LABELS[rec.source], Date.now(), true));
  }
  recordExecution(deps.db, req.sessionId, traceId, 'dictionary', deps.data.signDictionary.length);
  const allTokens = rec.glossSequence ?? [];
  emit('recognition_received', `收到 ${allTokens.length} 个 Gloss`, { count: allTokens.length });
  recordRecognition(deps.db, { ...rec, sessionId: req.sessionId });

  const fail = (
    errorCode: string,
    notice: string,
    extra: Partial<SignToTextResponse> = {},
  ): SignToTextResponse => {
    const result: SignToTextResponse = {
      inputGlosses: allTokens.map((token) => token.gloss),
      status: 'unsupported',
      translation: null,
      scene,
      intent: null,
      candidates: [],
      needsConfirmation: false,
      contextUsed: ['scene'],
      evidence: [],
      degradation: { llm: 'not_used' },
      errorCode,
      notice,
      traceId,
      ...extra,
    };
    appendTurn(deps.db, req.sessionId, 'user', `[手语] ${allTokens.map((t) => t.gloss).join(' / ') || '未检测到手势'}`, traceId);
    appendTurn(deps.db, req.sessionId, 'assistant', notice, traceId);
    persistTranslation(deps.db, req.sessionId, 'sign2text', traceId, { ...result, source: rec.source }, false);
    return result;
  };

  if (rec.status === 'no_detection' || allTokens.length === 0) {
    return fail('NO_HAND_DETECTED', '画面中没有检测到手，请把手放到摄像头前再试一次。');
  }

  // 本地 TFNet 输出 CE-CSL 的开放词表，不能按 50 词词库过滤，全部词序交给中文整理。
  const openVocabulary = rec.source === 'tfnet_cslr';
  const knownTokens: GlossToken[] = [];
  const unknownGlosses: string[] = [];
  for (const t of allTokens) {
    if (openVocabulary || lookups.glossByWord.has(t.gloss) || lookups.dictionaryTerms.has(t.gloss)) knownTokens.push(t);
    else unknownGlosses.push(t.gloss);
  }
  if (knownTokens.length === 0) {
    return fail('UNKNOWN_GLOSS', `词表里还没有「${unknownGlosses.join('、')}」，可以换一种说法或手动输入。`);
  }

  const context = readContext(deps.db, req.sessionId, scene);
  emit(
    'context_loaded',
    `场景：${SCENE_LABELS[scene]}；主题：${context.topic ?? '未确定'}`,
  );

  const turns = recentTurns(deps.db, req.sessionId, 8);
  const memories = retrieveMemories(deps.db, req.sessionId, 3);
  emit(
    'memory_retrieved',
    `读取 ${turns.length} 轮对话${memories.length > 0 ? `、${memories.length} 条已授权记忆` : ''}`,
    { count: turns.length },
  );

  const words = knownTokens.map((t) => t.gloss);
  const hits = retrieveKnowledge(deps.db, scene, words, context.topic);
  emit(
    'knowledge_retrieved',
    hits.length > 0 ? `检索到 ${hits.length} 条场景知识` : '没有检索到相关场景知识',
    { count: hits.length, ids: hits.map((h) => h.id) },
  );

  const reasoning = await reasonForTurn(deps, req.sessionId, traceId, {
    task: 'sign2text',
    scene,
    glosses: knownTokens,
    context,
    recent: turns,
    knowledge: hits,
    glossDict: deps.data.glosses.map((g) => ({ gloss: g.gloss, meaning: g.meaning, scenes: g.scenes })),
    assetVocabulary: deps.data.assets.map((a) => ({
      concept: a.gloss,
      assetId: a.id,
      verified: a.verified,
    })),
  });

  if (scene === 'general') {
    const literal = words.join('');
    const expected = pronouns(literal);
    const valid = reasoning.candidates.filter((draft) => pronouns(draft.meaning) === expected);
    if (!reasoning.reply || pronouns(reasoning.reply) !== expected) {
      reasoning.reply = valid[0]?.meaning ?? literal;
      reasoning.degradation = { llm: 'invalid_output', note: '整理结果改变了人称或缺少译文，已保留识别词序。' };
    }
    reasoning.candidates = valid.length ? valid : [{ meaning: reasoning.reply, evidenceIds: [] }];
  }
  const mergedEntities: Entities = {
    ...mergeGlossSlots(knownTokens, lookups),
    ...sanitizeEntities(reasoning.entities),
  };

  const drafts =
    reasoning.candidates.length > 0
      ? reasoning.candidates
      : [{ meaning: `我想说：${words.join('、')}。`, evidenceIds: [] }];

  const missing = filterCoveredSlots(reasoning.missingSlots, {
    ...context.entities,
    ...mergedEntities,
  });
  const cvConf = averageConfidence(knownTokens);
  const uniqueDrafts = scene === 'general' ? drafts : dedupeByMeaning(drafts);
  const candidates = scoreCandidates(
    uniqueDrafts.map((d) => ({
      meaning: d.meaning,
      evidenceIds: d.evidenceIds.filter((id) => hits.some((h) => h.id === id)),
    })),
    cvConf,
    mergedEntities,
    hits,
    missing.length > 0 ? 1 : 0,
  );

  const decision = decideAmbiguity({
    recognitionStatus: rec.status,
    cvConfidence: cvConf,
    candidates,
    missingSlots: missing,
    evidenceCount: hits.length,
    scene,
  });

  const reply = reasoning.reply ?? candidates[0]?.meaning ?? null;
  const knownRecords = knownTokens
    .map((t) => lookups.glossByWord.get(t.gloss))
    .filter((g): g is NonNullable<typeof g> => Boolean(g));
  // 上下文里已经确定的实体是合法的，不能算幻觉
  const allowedEntities: Entities = { ...context.entities, ...mergedEntities };
  const hallu = detectUnsupportedEntities(reply, allowedEntities, knownRecords, deps.data.glosses);
  if (hallu.suspected) {
    decision.needsConfirmation = true;
    decision.reasons.push(`译文中出现了输入里没有的信息：${hallu.terms.join('、')}`);
  }

  emit(
    'ambiguity_check',
    decision.needsConfirmation ? `需要确认：${decision.reasons.join('；')}` : '证据充分，可直接生成译文',
    { count: candidates.length },
  );

  const evidence: EvidenceRef[] = hits.map((h) => ({
    kind: 'kb' as const,
    id: h.id,
    title: h.title,
    verified: h.verified,
  }));

  const contextUsed = ['scene'];
  if (context.topic) contextUsed.push('topic');
  if (turns.length > 0) contextUsed.push('recent_turns');
  if (memories.length > 0) contextUsed.push('memory');
  for (const h of hits) contextUsed.push(`kb:${h.id}`);

  const unknownNotice =
    unknownGlosses.length > 0 ? `未收录的词已忽略：${unknownGlosses.join('、')}` : undefined;

  if (decision.needsConfirmation) {
    emit('awaiting_confirmation', decision.question ?? '需要用户确认');
    appendTurn(deps.db, req.sessionId, 'user', `[手语] ${words.join(' / ')}`, traceId);
    if (decision.question) {
      appendTurn(deps.db, req.sessionId, 'assistant', decision.question, traceId);
    }
    const response: SignToTextResponse = {
      inputGlosses: allTokens.map((token) => token.gloss),
      status: 'needs_confirmation',
      translation: null,
      scene,
      intent: reasoning.intent,
      candidates: candidates as Candidate[],
      needsConfirmation: true,
      confirmationQuestion: decision.question,
      contextUsed,
      evidence,
      degradation: reasoning.degradation,
      errorCode: 'NEEDS_USER_CONFIRMATION',
      notice: unknownNotice,
      traceId,
    };
    persistTranslation(deps.db, req.sessionId, 'sign2text', traceId, { ...response, source: rec.source }, true);
    return response;
  }

  emit('translation_generated', '已生成普通话译文');
  applyContextDelta(
    deps.db,
    req.sessionId,
    { topic: hits[0]?.topic ?? null, intent: reasoning.intent, entities: mergedEntities },
    scene,
  );
  emit('context_updated', '会话上下文已更新');
  appendTurn(deps.db, req.sessionId, 'user', `[手语] ${words.join(' / ')}`, traceId);
  if (reply) appendTurn(deps.db, req.sessionId, 'assistant', reply, traceId);

  const response: SignToTextResponse = {
    inputGlosses: allTokens.map((token) => token.gloss),
    status: 'success',
    translation: reply,
    scene,
    intent: reasoning.intent,
    candidates: candidates as Candidate[],
    needsConfirmation: false,
    contextUsed,
    evidence,
    degradation: reasoning.degradation,
    notice: unknownNotice,
    traceId,
  };
  persistTranslation(deps.db, req.sessionId, 'sign2text', traceId, { ...response, source: rec.source }, false);
  return response;
}
