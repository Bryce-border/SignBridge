import type { LlmClient, LlmReasoning, ReasoningRequest } from '../types';
import { modelCall } from '@signbridge/shared';
import { createMockProvider } from './providers/mock';
import { createOpenAiProvider } from './providers/openai';

export interface LlmConfig {
  provider: 'mock' | 'openai';
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  temperature: number;
}

export function llmConfigFromEnv(env: NodeJS.ProcessEnv = process.env): LlmConfig {
  const provider = (env.LLM_PROVIDER ?? 'mock').toLowerCase() === 'openai' ? 'openai' : 'mock';
  return {
    provider,
    baseUrl: env.LLM_BASE_URL ?? 'https://api.deepseek.com',
    apiKey: env.LLM_API_KEY ?? env.DEEPSEEK_API_KEY ?? '',
    model: env.LLM_MODEL ?? 'deepseek-flash',
    timeoutMs: Number(env.LLM_TIMEOUT_MS ?? 8000),
    temperature: Number(env.LLM_TEMPERATURE ?? 0.2),
  };
}

/**
 * 组合客户端：优先真实模型，失败时自动落到规则引擎。
 * 降级是显式可见的（degradation.llm），不会把兜底结果伪装成模型输出。
 */
export function createLlmClient(cfg: LlmConfig): LlmClient {
  const mock = createMockProvider();
  const useRemote = cfg.provider === 'openai' && Boolean(cfg.apiKey) && Boolean(cfg.baseUrl);
  const remote = useRemote
    ? createOpenAiProvider({
        baseUrl: cfg.baseUrl,
        apiKey: cfg.apiKey,
        model: cfg.model,
        timeoutMs: cfg.timeoutMs,
        temperature: cfg.temperature,
      })
    : null;

  return {
    info() {
      if (!remote) {
        return {
          provider: 'mock',
          model: 'rule-table-v1',
          configured: false,
        };
      }
      return remote.info();
    },

    async reason(req: ReasoningRequest, observe): Promise<LlmReasoning> {
      const localReason = async () => {
        const start = Date.now();
        try { return await mock.reason(req); }
        finally { observe?.(modelCall('language', mock.info().model, start, true)); }
      };
      if (!remote) {
        const r = await localReason();
        return {
          ...r,
          degradation: {
            llm: 'mock',
            note:
              cfg.provider === 'openai'
                ? '已选择 openai 但未配置 LLM_API_KEY，使用离线规则'
                : '未配置远程模型，使用离线规则',
          },
        };
      }

      try {
        const r = await remote.reason(req, observe);
        return { ...r, degradation: { llm: 'ok' } };
      } catch (err) {
        const message = (err as Error).message ?? '未知错误';
        const isTimeout = (err as Error).name === 'LlmTimeoutError' || /超时/.test(message);
        const fallback = await localReason();
        return {
          ...fallback,
          degradation: {
            llm: isTimeout ? 'timeout' : 'invalid_output',
            note: message.slice(0, 200),
          },
        };
      }
    },
  };
}
