import type { FastifyInstance } from 'fastify';
import type { SignAsset } from '@signbridge/shared';
import type { RouteContext } from './types';

export async function registerAssetRoutes(app: FastifyInstance, ctx: RouteContext): Promise<void> {
  app.get('/api/assets', async (): Promise<{ assets: SignAsset[] }> => {
    return {
      assets: ctx.data.assets.map((a) => ({
        id: a.id,
        gloss: a.gloss,
        mediaType: a.mediaType,
        path: a.path,
        source: a.source,
        verified: a.verified,
        reviewer: a.reviewer,
        license: a.license,
      })),
    };
  });
}
