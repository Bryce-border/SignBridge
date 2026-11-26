import type { FastifyInstance } from 'fastify';
import { saveRecordingsSchema } from '@signbridge/shared';
import type { SaveRecordingsResponse, TemplateStatus } from '@signbridge/shared';
import { rebuildTemplates, saveRecording, templateStatus } from '../store/templates';
import type { RouteContext } from './types';

export async function registerRecordingRoutes(
  app: FastifyInstance,
  ctx: RouteContext,
): Promise<void> {
  app.post(
    '/api/recordings',
    { bodyLimit: 32 * 1024 * 1024 },
    async (req): Promise<SaveRecordingsResponse> => {
      const body = saveRecordingsSchema.parse(req.body);
      const saved = saveRecording(ctx.config.root, body);
      const rebuilt = rebuildTemplates(ctx.config.root);
      app.log.info(
        `采集已保存：${saved.file}（${rebuilt.words} 词 / ${rebuilt.sequences} 段），阈值 ${rebuilt.threshold}`,
      );
      return {
        saved: true,
        file: saved.file,
        words: rebuilt.words,
        sequences: rebuilt.sequences,
        threshold: rebuilt.threshold,
        templatesUrl: '/templates.json',
      };
    },
  );

  app.get('/api/recordings/status', async (): Promise<TemplateStatus> => {
    return templateStatus(ctx.config.root);
  });
}
