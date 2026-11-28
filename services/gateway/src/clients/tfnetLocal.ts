import { modelCall } from '@signbridge/shared';
import type { ModelCall } from '@signbridge/shared';

export const TFNET_MODEL_ID = 'TFNet CE-CSL';

export interface TfnetConfig {
  baseUrl: string;
  timeoutMs: number;
}

export function tfnetConfigFromEnv(env: NodeJS.ProcessEnv = process.env): TfnetConfig {
  return {
    baseUrl: env.TFNET_URL || 'http://127.0.0.1:8791',
    timeoutMs: Number(env.TFNET_TIMEOUT_MS ?? 60_000),
  };
}

export interface TfnetRecognition {
  status: 'success' | 'uncertain' | 'unavailable';
  modelId: string;
  glosses: string[];
  frames: number;
  seconds: number | null;
  notice?: string;
  call: ModelCall;
}

/** 把整段视频交给本机常驻的 TFNet 服务，推理全程在本机，不产生 token。 */
export function createTfnetRecognizer(
  config: TfnetConfig = tfnetConfigFromEnv(),
  fetcher: typeof fetch = fetch,
) {
  return async function recognize(video: Uint8Array): Promise<TfnetRecognition> {
    const at = Date.now();
    const result = (status: TfnetRecognition['status'], extra: Partial<TfnetRecognition> = {}): TfnetRecognition => ({
      status, modelId: TFNET_MODEL_ID, glosses: [], frames: 0, seconds: null,
      call: modelCall('recognition', TFNET_MODEL_ID, at, true), ...extra,
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);
    try {
      const response = await fetcher(`${config.baseUrl.replace(/\/$/, '')}/recognize`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: new Blob([video as unknown as BlobPart], { type: 'application/octet-stream' }),
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => null) as
        { glosses?: unknown; frames?: unknown; seconds?: unknown; error?: unknown } | null;
      if (!response.ok) {
        const reason = typeof payload?.error === 'string' ? `：${payload.error}` : '';
        return result('unavailable', { notice: `本地手语识别服务返回 HTTP ${response.status}${reason}` });
      }
      if (!payload || !Array.isArray(payload.glosses) || !payload.glosses.every((word) => typeof word === 'string')) {
        return result('unavailable', { notice: '本地手语识别服务的响应格式无效。' });
      }
      const glosses = (payload.glosses as string[]).map((word) => word.trim()).filter(Boolean).slice(0, 16);
      const frames = typeof payload.frames === 'number' ? payload.frames : 0;
      const seconds = typeof payload.seconds === 'number' ? payload.seconds : null;
      if (glosses.length === 0) {
        return result('uncertain', { frames, seconds, notice: '模型没有从这段视频中识别出手语词，请让上半身和双手完整入镜后重比一次。' });
      }
      return result('success', { glosses, frames, seconds });
    } catch (error) {
      const notice = (error as Error).name === 'AbortError'
        ? '本地手语识别超时，请缩短视频后重试。'
        : '无法连接本地手语识别服务，请先运行 scripts/csl/tfnet_server.py。';
      return result('unavailable', { notice });
    } finally {
      clearTimeout(timer);
    }
  };
}
