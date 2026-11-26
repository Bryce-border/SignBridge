import { z } from 'zod';
import { ENTITY_KEYS, modelCall } from '@signbridge/shared';
import type { EntityKey } from '@signbridge/shared';
import type { LlmClient, LlmReasoning, ReasoningRequest } from '../../types';
import { buildSign2TextPrompt, buildTextToSignPrompt } from '../prompts';

const llmOutputSchema = z.object({
  candidates: z
    .array(
      z.object({
        meaning: z.string().min(1),
        evidenceIds: z.array(z.string()).optional(),
      }),
    )
    .optional(),
  intent: z.string().nullish(),
  entities: z.record(z.any()).optional(),
  missingSlots: z.array(z.string()).optional(),
  reply: z.string().nullish(),
  concepts: z.array(z.string()).optional(),
});

export interface OpenAiConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  temperature: number;
}

function extractJson(text: string): unknown {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('模型输出不是合法 JSON');
  }
}

export class LlmTimeoutError extends Error {}

export function createOpenAiProvider(cfg: OpenAiConfig): LlmClient {
  return {
    info() {
      return { provider: 'openai', model: cfg.model, configured: true };
    },

    async reason(req: ReasoningRequest, observe): Promise<LlmReasoning> {
      const { system, user } =
        req.task === 'text2sign' ? buildTextToSignPrompt(req) : buildSign2TextPrompt(req);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);

      let text = '';
      const start = Date.now();
      let usage: unknown;
      let model = cfg.model;
      try {
        const res = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${cfg.apiKey}`,
          },
          body: JSON.stringify({
            model: cfg.model,
            ...(cfg.model === 'deepseek-v4.1-flash' ? { enable_thinking: false } : {}),
            temperature: cfg.temperature,
            max_tokens: 800,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: system },
              { role: 'user', content: user },
            ],
          }),
          signal: controller.signal,
        });

        if (!res.ok) {
          const body = await res.json().catch(() => null);
          usage = body?.usage;
          throw new Error(`LLM 返回 ${res.status}`);
        }
        const json: any = await res.json();
        usage = json?.usage;
        model = typeof json?.model === 'string' ? json.model : cfg.model;
        text = json?.choices?.[0]?.message?.content ?? '';
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          throw new LlmTimeoutError(`LLM 超时（${cfg.timeoutMs}ms）`);
        }
        throw err;
      } finally {
        clearTimeout(timer);
        observe?.(modelCall('language', model, start, false, usage));
      }

      const parsed = llmOutputSchema.parse(extractJson(text));
      const missingSlots = (parsed.missingSlots ?? []).filter((s): s is EntityKey =>
        (ENTITY_KEYS as readonly string[]).includes(s),
      );

      const entities: Record<string, string | string[] | null> = {};
      for (const [k, v] of Object.entries(parsed.entities ?? {})) {
        if (!(ENTITY_KEYS as readonly string[]).includes(k)) continue;
        if (v === null || typeof v === 'string') entities[k] = v as string | null;
        else if (Array.isArray(v)) entities[k] = v.filter((x) => typeof x === 'string');
      }

      const candidates = (parsed.candidates ?? [])
        .filter((c) => c.meaning && c.meaning.trim().length > 0)
        .slice(0, 4)
        .map((c) => ({ meaning: c.meaning.trim(), evidenceIds: c.evidenceIds ?? [] }));

      return {
        candidates,
        intent: parsed.intent ?? null,
        entities,
        missingSlots,
        reply: parsed.reply ?? candidates[0]?.meaning ?? null,
        concepts: parsed.concepts,
        degradation: { llm: 'ok' },
      };
    },
  };
}
