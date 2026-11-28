import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { AgentError, getSession, recordExecution } from '@signbridge/agent-service';
import { createTfnetRecognizer } from '../clients/tfnetLocal';
import type { TfnetRecognition } from '../clients/tfnetLocal';
import type { RouteContext } from './types';

const MAX_VIDEO_BYTES = 32 * 1024 * 1024;

const querySchema = z.object({
  sessionId: z.string().min(1),
  visionGroup: z.string().uuid().optional(),
});

export interface VideoRecognitionResponse {
  status: TfnetRecognition['status'];
  modelId: string;
  visionGroup: string;
  glosses: string[];
  frames: number;
  seconds: number | null;
  notice?: string;
}

/** 整段视频 → 本地 TFNet 识别。请求体是原始视频字节，会话信息放在查询参数里。 */
export async function registerVideoRecognitionRoutes(
  app: FastifyInstance,
  ctx: RouteContext,
  recognize = createTfnetRecognizer(),
): Promise<void> {
  await app.register(async (instance) => {
    instance.addContentTypeParser(
      ['application/octet-stream', 'video/mp4', 'video/webm', 'video/quicktime'],
      { parseAs: 'buffer', bodyLimit: MAX_VIDEO_BYTES },
      (_req, body, done) => done(null, body),
    );

    instance.post(
      '/api/translation/recognize-video',
      { bodyLimit: MAX_VIDEO_BYTES },
      async (req): Promise<VideoRecognitionResponse> => {
        const query = querySchema.parse(req.query);
        const session = getSession(ctx.db, query.sessionId);
        if (!session) throw new AgentError('SESSION_NOT_FOUND');
        const video = req.body;
        if (!Buffer.isBuffer(video) || video.length === 0) {
          throw new AgentError('VALIDATION_ERROR');
        }

        const group = query.visionGroup ?? randomUUID();
        const result = await recognize(video);
        recordExecution(ctx.db, query.sessionId, group, 'call', result.call);
        const summary = result.glosses.join(' / ') || result.notice || '未识别出手语词';
        recordExecution(ctx.db, query.sessionId, group, 'step', {
          stage: 'vision_recognized',
          message: `本地整段识别 · ${result.modelId} · ${result.frames} 帧 · ${summary}`,
          detail: { count: result.glosses.length, ids: result.glosses, captureStage: 'vision_final' },
          at: Date.now(),
        });
        ctx.executionChanged?.(query.sessionId, group);

        return {
          status: result.status,
          modelId: result.modelId,
          visionGroup: group,
          glosses: result.glosses,
          frames: result.frames,
          seconds: result.seconds,
          notice: result.notice,
        };
      },
    );
  });
}
