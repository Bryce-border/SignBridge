import type {
  ConversationMessageResponse,
  Entities,
  Scene,
  SignToTextRequest,
  SignToTextResponse,
  TextToSignRequest,
  TextToSignResponse,
} from '@signbridge/shared';
import { ENTITY_KEYS, modelCall } from '@signbridge/shared';
import type { AgentDeps, AgentDataLookups } from './types';
import { buildLookups } from './types';
import { runSignToText } from './translation/signToText';
import { runTextToSign } from './translation/textToSign';
import { appendTurn } from './memory/memoryStore';
import { getSession, persistTranslation } from './repository';
import { applyContextDelta } from './context/contextManager';
import { AgentError } from './errors';
import { newId } from './util/id';
import { recordExecution, turnExecution } from './execution';

export interface ConfirmChoice {
  meaning: string;
  evidenceIds: string[];
}

interface PendingResult {
  output_json: string;
}

function normalize(s: string): string {
  return s.replace(/[，。！？、,.!?~\s]/g, '');
}

/** 用户回答可能是点选的候选，也可能是一句话。先精确匹配，再按字重叠度挑选。 */
export function pickCandidate(
  candidates: ConfirmChoice[],
  answer: string,
): ConfirmChoice | null {
  if (candidates.length === 0) return null;
  const a = normalize(answer);
  if (!a) return candidates[0];

  const exact = candidates.find((c) => {
    const m = normalize(c.meaning);
    return m === a || m.includes(a) || a.includes(m);
  });
  if (exact) return exact;

  let best = candidates[0];
  let bestScore = -1;
  for (const c of candidates) {
    const m = normalize(c.meaning);
    let score = 0;
    for (const ch of new Set(a)) if (m.includes(ch)) score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

export interface Agent {
  /** 手语 → 普通话 */
  signToText(req: SignToTextRequest): Promise<SignToTextResponse>;
  /** 普通话 → 手语素材计划 */
  textToSign(req: TextToSignRequest): Promise<TextToSignResponse>;
  /** 用户对确认问题的回答 */
  confirmAnswer(
    sessionId: string,
    text: string,
    replyTo?: string,
  ): Promise<ConversationMessageResponse>;
  lookups: AgentDataLookups;
}

/**
 * 固定工作流 Agent。没有自主循环、没有工具选择分支，
 * 这样每条路径都能被测试覆盖，也便于在路演里解释清楚。
 */
export function createAgent(initial: AgentDeps): Agent {
  const deps: AgentDeps = { ...initial, emit(event) {
    const { sessionId, traceId, ...step } = event;
    recordExecution(initial.db, sessionId, traceId, 'step', step);
    initial.emit?.(event);
  } };
  const lookups = buildLookups(deps.data);

  return {
    lookups,

    async signToText(req: SignToTextRequest) {
      const result = await runSignToText(deps, lookups, req);
      result.execution = turnExecution(deps.db, req.sessionId, result.traceId);
      return result;
    },

    async textToSign(req: TextToSignRequest) {
      const result = await runTextToSign(deps, lookups, req);
      result.execution = turnExecution(deps.db, req.sessionId, result.traceId);
      return result;
    },

    async confirmAnswer(sessionId, text, replyTo) {
      const traceId = newId('t');
      const start = Date.now();
      const session = getSession(deps.db, sessionId);
      if (!session) throw new AgentError('SESSION_NOT_FOUND');
      const scene = session.scene as Scene;

      const pending = deps.db
        .prepare(
          `SELECT output_json FROM translation_results
            WHERE session_id = ? AND direction = 'sign2text' AND needs_confirmation = 1
            ORDER BY created_at DESC, rowid DESC LIMIT 1`,
        )
        .get(sessionId) as PendingResult | undefined;

      let chosen: ConfirmChoice | null = null;
      let intent: string | null = null;

      if (pending) {
        try {
          const out = JSON.parse(pending.output_json) as {
            intent?: string | null;
            candidates?: ConfirmChoice[];
          };
          intent = out.intent ?? null;
          chosen = pickCandidate(out.candidates ?? [], text);
        } catch {
          chosen = null;
        }
      }

      if (chosen) {
        const entities: Entities = {};
        for (const g of deps.data.glosses) {
          for (const [key, value] of Object.entries(g.slots ?? {})) {
            if (!value) continue;
            if (!(ENTITY_KEYS as readonly string[]).includes(key)) continue;
            if (chosen.meaning.includes(value)) entities[key as keyof Entities] = value;
          }
        }
        const kb = chosen.evidenceIds[0]
          ? deps.data.knowledge.find((k) => k.id === chosen!.evidenceIds[0])
          : undefined;

        applyContextDelta(
          deps.db,
          sessionId,
          { topic: kb?.topic ?? null, intent, entities },
          scene,
        );

        // 该轮已处理，避免下一次确认重复命中
        deps.db
          .prepare(
            `UPDATE translation_results SET needs_confirmation = 0
              WHERE session_id = ? AND needs_confirmation = 1`,
          )
          .run(sessionId);
      }

      appendTurn(deps.db, sessionId, 'user', text, traceId);
      if (chosen) appendTurn(deps.db, sessionId, 'assistant', chosen.meaning, traceId);

      const response: ConversationMessageResponse = {
        status: 'success',
        translation: chosen?.meaning ?? text,
        contextUpdated: chosen
          ? [`intent=${intent ?? '未确定'}`, `evidence=${chosen.evidenceIds.join(',') || '无'}`]
          : [],
        needsConfirmation: false,
        traceId,
      };

      persistTranslation(
        deps.db,
        sessionId,
        'sign2text',
        traceId,
        { kind: 'confirm', text, replyTo: replyTo ?? null, chosen },
        false,
      );
      recordExecution(deps.db, sessionId, traceId, 'call', modelCall('confirmation', '候选确认', start, true));
      deps.emit?.({ sessionId, traceId, stage: 'confirmation_resolved', message: chosen ? '已记录用户选择的候选含义。' : '已记录用户输入的确认回答。', at: Date.now() });
      response.execution = turnExecution(deps.db, sessionId, traceId);
      return response;
    },
  };
}
