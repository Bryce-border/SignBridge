import type {
  ConversationMessageResponse,
  SignToTextRequest,
  SignToTextResponse,
  TextToSignRequest,
  TextToSignResponse,
} from '@signbridge/shared';
import type { Agent } from '@signbridge/agent-service';
import type { AppConfig } from '../config';

export interface AgentPort {
  signToText(req: SignToTextRequest): Promise<SignToTextResponse>;
  textToSign(req: TextToSignRequest): Promise<TextToSignResponse>;
  confirmAnswer(sessionId: string, text: string, replyTo?: string): Promise<ConversationMessageResponse>;
}

async function postJson<T>(url: string, body: unknown, timeoutMs = 15000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : {};
    if (!res.ok) {
      const err = new Error(json?.message ?? `agent 服务返回 ${res.status}`) as Error & {
        code?: string;
        httpStatus?: number;
      };
      err.code = json?.code ?? 'INTERNAL_ERROR';
      err.httpStatus = res.status;
      throw err;
    }
    return json as T;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 默认进程内直连（少一个进程 = 少一类现场故障）。
 * 设 AGENT_MODE=http 时改为调用独立 Agent 服务，用于团队并行开发时的边界隔离。
 */
export function createAgentPort(config: AppConfig, inprocess: Agent | null): AgentPort {
  if (config.agentMode === 'inprocess') {
    if (!inprocess) throw new Error('AGENT_MODE=inprocess 但未提供 Agent 实例');
    return {
      signToText: (req) => inprocess.signToText(req),
      textToSign: (req) => inprocess.textToSign(req),
      confirmAnswer: (sessionId, text, replyTo) => inprocess.confirmAnswer(sessionId, text, replyTo),
    };
  }

  const base = config.agentHttpUrl.replace(/\/$/, '');
  return {
    signToText: (req) => postJson<SignToTextResponse>(`${base}/agent/sign-to-text`, req),
    textToSign: (req) => postJson<TextToSignResponse>(`${base}/agent/text-to-sign`, req),
    confirmAnswer: (sessionId, text, replyTo) =>
      postJson<ConversationMessageResponse>(`${base}/agent/confirm`, { sessionId, text, replyTo }),
  };
}
