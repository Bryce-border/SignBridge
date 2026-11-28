import type { Degradation } from './contracts';

export type CallStage = 'vision_preview' | 'vision_final' | 'vision_practice' | 'vision_replay' | 'language' | 'dictionary' | 'confirmation' | 'recognition' | 'mt_translation';
export interface ModelCall {
  stage: CallStage;
  model: string;
  status: 'reported' | 'unreported' | 'local';
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  at: number;
  durationMs: number;
}
export interface ExecutionStep {
  stage: string;
  message: string;
  at: number;
  detail?: { count?: number; ids?: string[]; captureStage?: 'vision_preview' | 'vision_final' | 'vision_practice' };
}
export interface TokenUsageSummary {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  reportedCalls: number;
  unreportedCalls: number;
  localCalls: number;
  missingInputCalls: number;
  missingOutputCalls: number;
  missingTotalCalls: number;
  legacyTurns: number;
}
export interface TurnExecution {
  steps: ExecutionStep[];
  calls: ModelCall[];
  durationMs: number;
  usage: TokenUsageSummary;
  dictionarySize?: number;
  degradation?: Degradation;
}

/** 部分服务仅返回总量。保留缺失分项，不将它们换算为零。 */
export function modelCall(stage: CallStage, model: string, at: number, local: boolean, usage?: unknown): ModelCall {
  const raw = (usage ?? {}) as Record<string, unknown>;
  const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
  const inputTokens = local ? 0 : count(raw.prompt_tokens);
  const outputTokens = local ? 0 : count(raw.completion_tokens);
  const totalTokens = local ? 0 : count(raw.total_tokens)
    ?? (inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null);
  const reported = inputTokens !== null || outputTokens !== null || totalTokens !== null;
  return { stage, model, at, durationMs: Math.max(0, Date.now() - at), inputTokens, outputTokens, totalTokens,
    status: local ? 'local' : reported ? 'reported' : 'unreported' };
}

export function summarizeUsage(calls: ModelCall[], legacyTurns = 0): TokenUsageSummary {
  const result: TokenUsageSummary = { inputTokens: 0, outputTokens: 0, totalTokens: 0, reportedCalls: 0, unreportedCalls: 0,
    localCalls: 0, missingInputCalls: 0, missingOutputCalls: 0, missingTotalCalls: 0, legacyTurns };
  for (const call of calls) {
    if (call.status === 'local') { result.localCalls++; continue; }
    if (call.status === 'reported') result.reportedCalls++;
    else result.unreportedCalls++;
    if (call.inputTokens === null) result.missingInputCalls++;
    else result.inputTokens += call.inputTokens;
    if (call.outputTokens === null) result.missingOutputCalls++;
    else result.outputTokens += call.outputTokens;
    if (call.totalTokens === null) result.missingTotalCalls++;
    else result.totalTokens += call.totalTokens;
  }
  return result;
}
