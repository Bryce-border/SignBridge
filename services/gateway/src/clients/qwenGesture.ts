import { z } from 'zod';
import { modelCall, SIGN_VISION_MODEL } from '@signbridge/shared';
import type {
  SignDictionaryAction,
  SignDictionaryStep,
  SignRecognitionResponse,
} from '@signbridge/shared';
import type { SignDictionaryRecord } from '@signbridge/agent-service';
import { buildGesturePrompt, hasMatchingCues } from './gesturePrompt';

const qwenOutputSchema = z.object({
  sequence: z.array(z.object({
    gloss: z.string().min(1),
    confidence: z.number().min(0).max(1).default(0.5),
    cues: z.unknown().optional(),
    alternatives: z.array(z.object({
      gloss: z.string().min(1),
      confidence: z.number().min(0).max(1).default(0.25),
    })).optional(),
  })).max(16).default([]),
});

export interface QwenGestureConfig {
  baseUrl: string;
  apiKey: string;
  timeoutMs: number;
}

export function qwenGestureConfigFromEnv(env: NodeJS.ProcessEnv = process.env): QwenGestureConfig {
  const baseUrl = env.QWEN_BASE_URL || 'https://cn-beijing.maas.qianwenaiapi.com/compatible-mode/v1';
  // A shared workspace key may be reused only for the exact configured language endpoint.
  const sameWorkspaceKey = env.LLM_BASE_URL === baseUrl ? env.LLM_API_KEY : undefined;
  return {
    baseUrl,
    apiKey: env.DASHSCOPE_API_KEY || env.QWEN_API_KEY || sameWorkspaceKey || '',
    timeoutMs: Number(env.QWEN_VISION_TIMEOUT_MS ?? 45_000),
  };
}

function extractJson(content: unknown): unknown {
  const text = typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((part) => typeof part?.text === 'string' ? part.text : '').join('\n')
      : '';
  const cleaned = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
    throw new SyntaxError('Qwen response did not contain JSON');
  }
}

function actionFor(
  gloss: string,
  dictionaryByTerm: Map<string, SignDictionaryRecord>,
  sequence: number,
  confidence: number,
): SignDictionaryAction | null {
  const entry = dictionaryByTerm.get(gloss.trim());
  if (!entry) return null;
  const composedFrom: SignDictionaryStep[] | null = entry.composedFrom?.map((part) => ({
    gloss: part.gloss,
    dictionaryLabel: part.dictionaryLabel,
    actionDescription: part.actionDescription,
    imagePath: part.imagePath,
  })) ?? null;
  return {
    gloss: entry.gloss,
    sequence,
    matchedText: gloss.trim(),
    dictionaryLabel: entry.dictionaryLabel,
    actionDescription: entry.actionDescription ?? '',
    actionPhases: entry.actionPhases,
    imagePath: entry.imagePath,
    composedFrom,
    matchType: entry.matchType,
    signerVerified: entry.signerVerified,
    reviewNote: entry.reviewNote,
    confidence,
  };
}

function unavailable(modelId: string, notice: string): SignRecognitionResponse {
  return { status: 'unavailable', modelId, recognizedSequence: [], unmatchedGlosses: [], notice };
}

async function requestChatVision(config: QwenGestureConfig, frames: string[],
  prompt: string, signal: AbortSignal, fetcher: typeof fetch): Promise<{ modelId: string; content?: unknown; usage?: unknown; notice?: string }> {
  let modelId: string = SIGN_VISION_MODEL;
  let usage: unknown;
  const response = await fetcher(`${config.baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: SIGN_VISION_MODEL,
      modalities: ['text'],
      reasoning_effort: 'none',
      stream: true,
      stream_options: { include_usage: true },
      max_tokens: 1200,
      messages: [
        { role: 'system', content: '你是中国手语词汇识别器。基于动作过程和顺序识别，只返回约定 JSON。' },
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            ...frames.map((url) => ({ type: 'image_url', image_url: { url } })),
          ],
        },
      ],
    }),
    signal,
  });

  if (!response.ok) {
    const body = await response.json().catch(() => null);
    usage = body?.usage;
    return { modelId, usage, notice: `多模态服务返回 HTTP ${response.status}，请检查模型权限和地域配置。` };
  }

  const payload = await response.text();
  let content: unknown;
  if (response.headers.get('content-type')?.includes('text/event-stream')) {
    let answer = '';
    for (const line of payload.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue;
      const event = line.slice(5).trim();
      if (!event || event === '[DONE]') continue;
      const chunk = JSON.parse(event);
      if (chunk.usage) usage = chunk.usage;
      if (typeof chunk.model === 'string') modelId = chunk.model;
      if (chunk.error) return { modelId, usage, notice: '多模态模型在流式输出时返回错误。' };
      answer += chunk.choices?.[0]?.delta?.content ?? '';
    }
    content = answer;
  } else {
    const result = JSON.parse(payload);
    usage = result.usage;
    if (typeof result.model === 'string') modelId = result.model;
    content = result.choices?.[0]?.message?.content;
  }
  return { content, modelId, usage };
}

export function createQwenGestureRecognizer(
  config = qwenGestureConfigFromEnv(),
  fetcher: typeof fetch = fetch,
) {
  return async function recognize(
    frames: string[],
    dictionary: SignDictionaryRecord[],
    stage: 'vision_preview' | 'vision_final' | 'vision_practice' = 'vision_final',
  ): Promise<SignRecognitionResponse> {
    const at = Date.now();
    const requestedModelId = SIGN_VISION_MODEL;
    if (!config.apiKey) {
      return { ...unavailable(requestedModelId, '未配置 DASHSCOPE_API_KEY，多模态识别尚未启用。'), requestedModelId,
        call: modelCall(stage, '模型配置检查', at, true) };
    }
    if (frames.length > 1 && frames.every((frame) => frame === frames[0])) {
      return {
        status: 'uncertain', modelId: requestedModelId, requestedModelId, recognizedSequence: [], unmatchedGlosses: [],
        call: modelCall(stage, '重复画面检查', at, true),
        notice: '收到的画面完全相同。请检查摄像头预览是否在更新，再从动作开始处比划一次。',
      };
    }

    const dictionaryByTerm = new Map<string, SignDictionaryRecord>();
    for (const entry of dictionary) {
      dictionaryByTerm.set(entry.gloss, entry);
      for (const alias of entry.aliases) dictionaryByTerm.set(alias, entry);
    }

    const prompt = buildGesturePrompt(dictionary, stage === 'vision_preview');

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.timeoutMs);
    let usage: unknown;
    let reportedModel: string = requestedModelId;
    const call = () => modelCall(stage, reportedModel, at, false, usage);
    try {
      const reply = await requestChatVision(config, frames, prompt, controller.signal, fetcher);
      const content = reply.content;
      usage = reply.usage;
      reportedModel = reply.modelId;
      if (reply.notice) return { ...unavailable(reportedModel, reply.notice), requestedModelId, call: call() };
      const parsed = qwenOutputSchema.parse(extractJson(content));
      const recognizedSequence: SignRecognitionResponse['recognizedSequence'] = [];
      const unmatchedGlosses: string[] = [];
      const insufficientEvidence = new Set<string>();

      for (const [index, word] of parsed.sequence.entries()) {
        const dictionaryAction = actionFor(word.gloss, dictionaryByTerm, index + 1, word.confidence);
        if (!dictionaryAction) {
          unmatchedGlosses.push(word.gloss);
          continue;
        }
        if (!hasMatchingCues(dictionaryAction.gloss, word.cues)) {
          insufficientEvidence.add(dictionaryAction.gloss);
          continue;
        }
        const alternatives: SignRecognitionResponse['recognizedSequence'][number]['alternatives'] = [];
        for (const alternative of word.alternatives ?? []) {
          const candidate = actionFor(
            alternative.gloss,
            dictionaryByTerm,
            index + 1,
            alternative.confidence,
          );
          if (candidate && candidate.gloss !== dictionaryAction.gloss) {
            alternatives.push({
              gloss: candidate.gloss,
              confidence: alternative.confidence,
              dictionaryAction: candidate,
            });
          }
        }
        recognizedSequence.push({
          gloss: dictionaryAction.gloss,
          confidence: word.confidence,
          dictionaryAction,
          alternatives,
        });
      }

      const status = recognizedSequence.length === 0
        ? 'uncertain'
        : insufficientEvidence.size || recognizedSequence.some((word) => word.confidence < 0.6 || word.alternatives.length > 0)
          ? 'uncertain'
          : 'success';
      const notice = insufficientEvidence.size
        ? `「${[...insufficientEvidence].join('、')}」的手形、方向或后续动作尚未确认，请让手指和完整动作入镜再试。`
        : unmatchedGlosses.length
        ? `模型返回了词库之外的词，已过滤：${unmatchedGlosses.join('、')}`
        : recognizedSequence.length === 0
          ? '这段画面暂时无法与词库动作描述匹配，请调整手部位置后再试。'
          : undefined;

      return { status, modelId: reportedModel, requestedModelId, recognizedSequence, unmatchedGlosses, notice, call: call() };
    } catch (error) {
      const message = (error as Error).name === 'AbortError'
        ? '多模态识别请求超时，请缩短片段后重试。'
        : error instanceof SyntaxError || error instanceof z.ZodError
        ? '模型返回的识别结果格式无效，请重新比划。'
        : '多模态识别暂时不可用，请检查网络与模型配置。';
      return { ...unavailable(reportedModel, message), requestedModelId, call: call() };
    } finally {
      clearTimeout(timeout);
    }
  };
}
