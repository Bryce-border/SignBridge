import type { FastifyInstance } from 'fastify';
import {
  signRecognitionRequestSchema,
  signToTextRequestSchema,
  textToSignRequestSchema,
} from '@signbridge/shared';
import type {
  Scene,
  SignRecognitionResponse,
  SignToTextResponse,
  TextToSignResponse,
} from '@signbridge/shared';
import { createQwenGestureRecognizer } from '../clients/qwenGesture';
import { randomUUID } from 'node:crypto';
import { AgentError, appendTurn, getSession, linkVisionTurn, persistTranslation, recordExecution, turnExecution } from '@signbridge/agent-service';
import type { RouteContext } from './types';

export async function registerTranslationRoutes(
  app: FastifyInstance,
  ctx: RouteContext,
  recognize = createQwenGestureRecognizer(),
): Promise<void> {
  app.post('/api/translation/sign-to-text', async (req): Promise<SignToTextResponse> => {
    const body = signToTextRequestSchema.parse(req.body);
    return ctx.agent.signToText(body);
  });

  app.post('/api/translation/text-to-sign', async (req): Promise<TextToSignResponse> => {
    const body = textToSignRequestSchema.parse(req.body);
    return ctx.agent.textToSign(body);
  });

  app.post('/api/translation/recognize-sign', async (req): Promise<SignRecognitionResponse> => {
    const body = signRecognitionRequestSchema.parse(req.body);
    const session = getSession(ctx.db, body.sessionId);
    if (!session) throw new AgentError('SESSION_NOT_FOUND');
    const group = body.visionGroup ?? randomUUID();
    const result = await recognize(body.frames, ctx.data.signDictionary, body.stage);
    if (result.call) recordExecution(ctx.db, body.sessionId, group, 'call', result.call);
    const words = result.recognizedSequence.map((item) => item.gloss);
    const phase = { vision_preview: '预览', vision_practice: '跟练', vision_final: '最终识别' }[body.stage ?? 'vision_final'];
    recordExecution(ctx.db, body.sessionId, group, 'step', {
      stage: 'vision_recognized', message: `${phase} · ${result.modelId} · ${body.frames.length} 帧 · ${words.length ? words.join(' / ') : '未确认词条'}`,
      detail: { count: words.length, ids: words }, at: Date.now(),
    });
    const mapped = ctx.db.prepare('SELECT trace_id FROM vision_turns WHERE session_id=? AND vision_group=?').get(body.sessionId, group);
    let completedTrace = mapped?.trace_id as string | undefined;
    if (body.stage === 'vision_final' && body.visionGroup && !words.length && !completedTrace) {
      const traceId = randomUUID();
      linkVisionTurn(ctx.db, body.sessionId, group, traceId);
      completedTrace = traceId;
      const notice = result.notice || '本轮画面未确认手语词条。';
      recordExecution(ctx.db, body.sessionId, traceId, 'dictionary', ctx.data.signDictionary.length);
      const turn: SignToTextResponse = {
        inputGlosses: [],
        traceId, status: 'unsupported', translation: null, scene: session.scene as Scene,
        intent: null, candidates: [], needsConfirmation: false, contextUsed: [], evidence: [],
        degradation: { llm: 'not_used' }, notice,
      };
      appendTurn(ctx.db, body.sessionId, 'user', '[手语] 未确认手势', traceId);
      appendTurn(ctx.db, body.sessionId, 'assistant', notice, traceId);
      persistTranslation(ctx.db, body.sessionId, 'sign2text', traceId, { ...turn, source: 'qwen_multimodal' }, false);
      turn.execution = turnExecution(ctx.db, body.sessionId, traceId);
      result.incompleteTurn = turn;
    }
    ctx.executionChanged?.(body.sessionId, completedTrace ?? group);
    return result;
  });
}
