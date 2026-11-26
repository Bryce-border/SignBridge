import type { FastifyInstance } from 'fastify';
import type { HealthResponse } from '@signbridge/shared';
import type { RouteContext } from './types';

export async function registerHealthRoutes(app: FastifyInstance, ctx: RouteContext): Promise<void> {
  app.get('/api/health', async (): Promise<HealthResponse> => {
    const count = (table: string): number => {
      try {
        const row = ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n?: number };
        return row?.n ?? 0;
      } catch {
        return 0;
      }
    };

    const dbOk = count('sign_gloss') > 0;

    return {
      status: dbOk ? 'ok' : 'degraded',
      uptimeMs: Date.now() - ctx.startedAt,
      db: {
        ok: dbOk,
        path: ctx.config.dbPath,
        glosses: count('sign_gloss'),
        assets: count('sign_assets'),
        knowledge: count('scene_knowledge'),
      },
      llm: ctx.llm,
      agent: {
        mode: ctx.config.agentMode,
        workflow: 'fixed-8-step',
      },
    };
  });
}
