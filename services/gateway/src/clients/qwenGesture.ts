import { z } from 'zod';
import { modelCall, SIGN_VISION_MODEL } from '@signbridge/shared';
import type {
  SignDictionaryAction,
  SignRecognitionResponse,
} from '@signbridge/shared';
import { createDictionaryAction, indexDictionaryTerms } from '@signbridge/agent-service';
import type { SignDictionaryRecord } from '@signbridge/agent-service';
import { buildGesturePrompt, greetingFromFrames, hasMatchingCues } from './gesturePrompt';

const alternativeSchema = z.object({
  gloss: z.string().trim().min(1),
  confidence: z.number().min(0).max(1).default(0.25),
});

const qwenOutputSchema = z.object({
  sequence: z.array(z.object({
    gloss: z.string().min(1),
    confidence: z.number().min(0).max(1).default(0.5),
    cues: z.unknown().optional(),
    greetingFrames: z.unknown().optional(),
    // 单个备选项无效时，主词及其他备选仍可参与识别。
    alternatives: z.unknown().optional(),
  })).max(16),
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

function responseText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map(part => typeof part?.text === 'string' ? part.text : '').join('');
}

function extractJson(text: string): unknown {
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
  dictionaryByTerm: ReturnType<typeof indexDictionaryTerms>,
  sequence: number,
  confidence: number,
): (SignDictionaryAction & { confidence: number }) | null {
  const hit = dictionaryByTerm.get(gloss.trim());
  if (!hit) return null;
  const action = createDictionaryAction(hit.entry, hit.term, sequence, hit.fromComponent);
  return {
    ...action,
    composedFrom: action.composedFrom?.map(({ gloss, dictionaryLabel, actionDescription, imagePath }) =>
      ({ gloss, dictionaryLabel, actionDescription, imagePath })) ?? null,
    confidence,
  };
}

function unavailable(modelId: string, notice: string): SignRecognitionResponse {
  return { status: 'unavailable', modelId, recognizedSequence: [], unmatchedGlosses: [], notice };
}

async function requestChatVision(config: QwenGestureConfig, frames: string[],
  prompt: string, signal: AbortSignal, fetcher: typeof fetch) {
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
  let content = '';
  let finishReason: unknown;
  let invalidResponse = false;
  if (response.headers.get('content-type')?.includes('text/event-stream')) {
    for (const line of payload.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue;
      const event = line.slice(5).trim();
      if (!event || event === '[DONE]') continue;
      try {
        const chunk = JSON.parse(event);
        if (chunk.usage) usage = chunk.usage;
        if (typeof chunk.model === 'string') modelId = chunk.model;
        if (chunk.error) return { modelId, usage, notice: '多模态模型在流式输出时返回错误。' };
        const choice = chunk.choices?.[0];
        content += responseText(choice?.delta?.content);
        if (choice?.finish_reason != null) finishReason = choice.finish_reason;
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        invalidResponse = true;
      }
    }
  } else {
    try {
      const result = JSON.parse(payload);
      usage = result.usage;
      if (typeof result.model === 'string') modelId = result.model;
      const choice = result.choices?.[0];
      content = responseText(choice?.message?.content);
      finishReason = choice?.finish_reason;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      invalidResponse = true;
    }
  }
  if (invalidResponse) {
    return { modelId, usage, outputIssue: 'invalid_response' as const, notice: '多模态服务的响应包无法解析。' };
  }
  if (finishReason === 'length') {
    return { modelId, usage, outputIssue: 'truncated' as const, notice: '模型达到输出长度上限，识别结果被截断。' };
  }
  if (!content.trim()) {
    return { modelId, usage, outputIssue: 'empty_content' as const, notice: '模型没有返回识别结果文本。' };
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
    earlierPoint = false,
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

    const dictionaryByTerm = indexDictionaryTerms(dictionary);

    const prompt = buildGesturePrompt(dictionary, stage === 'vision_preview', earlierPoint);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.timeoutMs);
    let usage: unknown;
    let reportedModel: string = requestedModelId;
    const call = () => modelCall(stage, reportedModel, at, false, usage);
    try {
      const reply = await requestChatVision(config, frames, prompt, controller.signal, fetcher);
      usage = reply.usage;
      reportedModel = reply.modelId;
      if (reply.notice !== undefined) return { ...unavailable(reportedModel, reply.notice), outputIssue: reply.outputIssue, requestedModelId, call: call() };
      const parsed = qwenOutputSchema.parse(extractJson(reply.content));
      const recognizedSequence: SignRecognitionResponse['recognizedSequence'] = [];
      const unmatchedGlosses: string[] = [];
      const insufficientEvidence = new Set<string>();
      const unresolvedAlternatives = new Set<string>();
      let unresolvedGreetingPrefix = false;

      for (const [index, word] of parsed.sequence.entries()) {
        let gloss = word.gloss.trim();
        const reviewGreeting = gloss === '你们好' || (gloss === '好' && parsed.sequence.length === 1);
        if (reviewGreeting) {
          const supported = greetingFromFrames(word.greetingFrames, frames.length);
          if (!supported || (gloss === '你们好' && supported !== gloss) || (earlierPoint && supported === '好')) {
            unresolvedGreetingPrefix ||= earlierPoint && gloss === '好';
            insufficientEvidence.add(gloss);
            continue;
          }
          gloss = supported;
        }
        const dictionaryAction = actionFor(gloss, dictionaryByTerm, index + 1, word.confidence);
        if (!dictionaryAction) {
          unmatchedGlosses.push(word.gloss);
          continue;
        }
        if (!reviewGreeting && !hasMatchingCues(dictionaryAction.gloss, word.cues)) {
          insufficientEvidence.add(dictionaryAction.gloss);
          continue;
        }
        const alternatives: SignRecognitionResponse['recognizedSequence'][number]['alternatives'] = [];
        const raw = word.alternatives ?? [];
        for (const item of Array.isArray(raw) ? raw : [raw]) {
          const alternative = alternativeSchema.safeParse(typeof item === 'string' ? { gloss: item } : item);
          const candidate = alternative.success
            ? actionFor(alternative.data.gloss, dictionaryByTerm, index + 1, alternative.data.confidence)
            : null;
          if (!candidate) {
            unresolvedAlternatives.add(dictionaryAction.gloss);
            continue;
          }
          if (candidate.gloss !== dictionaryAction.gloss) {
            alternatives.push({ gloss: candidate.gloss, confidence: candidate.confidence, dictionaryAction: candidate });
          }
        }
        recognizedSequence.push({
          gloss: dictionaryAction.gloss,
          confidence: word.confidence,
          dictionaryAction,
          alternatives,
        });
      }

      // A discarded prefix followed by a valid thumb must not become a complete one-word translation.
      if (insufficientEvidence.size && recognizedSequence.length === 1 && recognizedSequence[0].gloss === '好') {
        recognizedSequence.length = 0;
      }
      const status = recognizedSequence.length === 0
        ? 'uncertain'
        : insufficientEvidence.size || unresolvedAlternatives.size || recognizedSequence.some((word) => word.confidence < 0.6 || word.alternatives.length > 0)
          ? 'uncertain'
          : 'success';
      const notice = unresolvedGreetingPrefix
        ? '结尾看到了「好」，但前段指向动作尚未确认。请从起手开始再比划一次。'
        : insufficientEvidence.size
        ? `「${[...insufficientEvidence].join('、')}」的手形、方向或后续动作尚未确认，请让手指和完整动作入镜再试。`
        : unmatchedGlosses.length
        ? `模型返回了词库之外的词，已过滤：${unmatchedGlosses.join('、')}`
        : unresolvedAlternatives.size
        ? `「${[...unresolvedAlternatives].join('、')}」有备选词无法核对，已保留主词供确认。`
        : recognizedSequence.length === 0
          ? '这段画面暂时无法与词库动作描述匹配，请调整手部位置后再试。'
          : undefined;

      return { status, modelId: reportedModel, requestedModelId, recognizedSequence, unmatchedGlosses, notice, call: call() };
    } catch (error) {
      const outputIssue = error instanceof SyntaxError ? 'invalid_json' : error instanceof z.ZodError ? 'invalid_sequence' : undefined;
      const message = (error as Error).name === 'AbortError'
        ? '多模态识别请求超时，请缩短片段后重试。'
        : error instanceof SyntaxError
        ? '模型返回的识别文本无法解析为完整 JSON。'
        : error instanceof z.ZodError
        ? `模型返回的词序结构无效（${error.issues[0]?.path.join('.') || '根对象'}）。`
        : '多模态识别暂时不可用，请检查网络与模型配置。';
      return { ...unavailable(reportedModel, message), outputIssue, requestedModelId, call: call() };
    } finally {
      clearTimeout(timeout);
    }
  };
}
