import type { FastifyInstance } from 'fastify';
import type { DemoScript } from '@signbridge/shared';
import type { RouteContext } from './types';

export async function registerDemoRoutes(app: FastifyInstance, ctx: RouteContext): Promise<void> {
  app.get('/api/demo/scripts', async (): Promise<{ scripts: DemoScript[] }> => {
    return { scripts: ctx.data.demoScripts };
  });
}
