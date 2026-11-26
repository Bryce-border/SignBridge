import type { Scene, TextToSignRequest, TextToSignResponse } from '@signbridge/shared';
import type { AgentDeps, AgentDataLookups } from '../types';
import { AgentError } from '../errors';
import { getSession, persistTranslation } from '../repository';
import { readContext } from '../context/contextManager';
import { appendTurn } from '../memory/memoryStore';
import { validatePlan } from './validatePlan';
import { planDictionarySequence } from './dictionaryPlanner';
import { newId } from '../util/id';
import { recordExecution, reasonForTurn } from '../execution';
import { modelCall } from '@signbridge/shared';

export async function runTextToSign(
  deps: AgentDeps,
  lookups: AgentDataLookups,
  req: TextToSignRequest,
): Promise<TextToSignResponse> {
  const traceId = newId('t');
  const emit = (stage: string, message: string, detail?: { count?: number; ids?: string[] }) =>
    deps.emit?.({ sessionId: req.sessionId, traceId, stage, message, at: Date.now(), detail });

  const session = getSession(deps.db, req.sessionId);
  if (!session) throw new AgentError('SESSION_NOT_FOUND');
  const scene = session.scene as Scene;
  const start = Date.now();
  const dictionaryPlan = planDictionarySequence(req.text, deps.data.signDictionary);
  recordExecution(deps.db, req.sessionId, traceId, 'dictionary', deps.data.signDictionary.length);
  recordExecution(deps.db, req.sessionId, traceId, 'call', modelCall('dictionary', '日常手语词库', start, true));
  if (scene === 'general') {
    const { actions, unmatched } = dictionaryPlan;
    const status = actions.length === 0 ? 'unsupported' : unmatched.length ? 'partial' : 'complete';
    const response: TextToSignResponse = {
      semanticIntent: 'express_intent',
      signPlan: {
        intent: 'express_intent', participants: ['signer', 'staff'],
        actions: actions.map((item) => ({
          concept: item.gloss, sequence: item.sequence, signAssetId: null, verified: item.signerVerified,
        })),
        verified: actions.length > 0 && actions.every((item) => item.signerVerified),
        unsupportedConcepts: unmatched, status,
      },
      dictionaryActions: actions, dictionaryUnmatched: unmatched,
      degradation: { llm: 'not_used' }, rejectedConcepts: [], traceId,
      notice: unmatched.length ? `日常词库暂未覆盖：${unmatched.join('、')}` : undefined,
      errorCode: status === 'unsupported' ? 'SIGN_ASSET_NOT_FOUND' : undefined,
    };
    const words = actions.map((item) => item.gloss);
    emit('dictionary_retrieved', `日常词库命中 ${actions.length} 个动作`, { count: actions.length, ids: words });
    emit('translation_generated', unmatched.length ? `未覆盖：${unmatched.join('、')}` : '输入词语已全部匹配。');
    appendTurn(deps.db, req.sessionId, 'user', `[普通话] ${req.text}`, traceId);
    appendTurn(deps.db, req.sessionId, 'assistant', `[手语图解] ${words.join(' → ') || '未匹配'}`, traceId);
    persistTranslation(deps.db, req.sessionId, 'text2sign', traceId, response, false);
    return response;
  }

  const context = readContext(deps.db, req.sessionId, scene);
  emit('context_loaded', `使用综合日常手语词库；主题：${context.topic ?? '未确定'}`);

  const knownGlosses = new Set<string>([
    ...deps.data.glosses.map((g) => g.gloss),
    ...deps.data.signDictionary.map((entry) => entry.gloss),
    ...deps.data.signDictionary.flatMap((entry) => entry.aliases),
  ]);

  const reasoning = await reasonForTurn(deps, req.sessionId, traceId, {
    task: 'text2sign',
    scene,
    glosses: [],
    text: req.text,
    context,
    recent: [],
    knowledge: [],
    glossDict: deps.data.glosses.map((g) => ({ gloss: g.gloss, meaning: g.meaning, scenes: g.scenes })),
    assetVocabulary: deps.data.assets.map((a) => ({
      concept: a.gloss,
      assetId: a.id,
      verified: a.verified,
    })),
    dictionaryVocabulary: deps.data.signDictionary.map((entry) => ({
      concept: entry.gloss,
      aliases: entry.aliases,
      actionDescription: entry.actionDescription ?? entry.actionPhases.join('；'),
    })),
  });

  emit(
    'dictionary_retrieved',
    dictionaryPlan.actions.length
      ? `日常词库命中 ${dictionaryPlan.actions.length} 个动作`
      : '日常词库没有命中动作',
    {
      count: dictionaryPlan.actions.length,
      ids: dictionaryPlan.actions.map((action) => action.gloss),
    },
  );

  const concepts = (reasoning.concepts ?? []).filter((c) => typeof c === 'string' && c.trim());
  const { plan, rejected } = validatePlan(
    reasoning.intent ?? 'express_intent',
    concepts,
    lookups.assetByGloss,
    knownGlosses,
  );

  emit(
    'translation_generated',
    plan.status === 'complete'
      ? `已生成 ${plan.actions.length} 个手语动作`
      : `可表达 ${plan.actions.length} 个动作，缺失 ${plan.unsupportedConcepts.length} 个概念`,
    { count: plan.actions.length },
  );

  appendTurn(deps.db, req.sessionId, 'user', `[普通话] ${req.text}`, traceId);
  const summary = dictionaryPlan.actions.length > 0
    ? dictionaryPlan.actions.map((action) => action.gloss).join(' → ')
    : plan.status === 'unsupported'
      ? '素材库暂不支持该表达。'
      : plan.actions.map((a) => a.concept).join(' → ');
  appendTurn(deps.db, req.sessionId, 'assistant', `[手语素材] ${summary}`, traceId);

  const notice = dictionaryPlan.unmatched.length > 0
    ? `日常词库暂未覆盖：${dictionaryPlan.unmatched.join('、')}`
    : dictionaryPlan.actions.length > 0
      ? undefined
      : plan.unsupportedConcepts.length > 0
        ? `素材库暂不支持：${plan.unsupportedConcepts.join('、')}`
        : plan.status === 'unsupported'
          ? '素材库暂不支持该表达。'
          : undefined;

  const response: TextToSignResponse = {
    semanticIntent: plan.intent,
    signPlan: plan,
    dictionaryActions: dictionaryPlan.actions,
    dictionaryUnmatched: dictionaryPlan.unmatched,
    degradation: reasoning.degradation,
    rejectedConcepts: rejected,
    errorCode: plan.status === 'unsupported' && dictionaryPlan.actions.length === 0
      ? 'SIGN_ASSET_NOT_FOUND'
      : undefined,
    notice,
    traceId,
  };

  persistTranslation(deps.db, req.sessionId, 'text2sign', traceId, response, false);
  return response;
}
