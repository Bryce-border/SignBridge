import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { SignDictionaryRecord } from '@signbridge/agent-service';
import type { RouteContext } from './types';

const querySchema = z.object({ q: z.string().trim().max(40).optional() });
const imageParamsSchema = z.object({ file: z.string().regex(/^[A-Za-z0-9._-]+\.(png|jpg|jpeg|webp)$/) });

const IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

function matches(entry: SignDictionaryRecord, query: string): boolean {
  if (!query) return true;
  const terms = [entry.gloss, ...entry.aliases, entry.pinyin];
  return terms.some((term) => term.includes(query));
}

function exactMatch(entry: SignDictionaryRecord, query: string): boolean {
  return [entry.gloss, ...entry.aliases].includes(query);
}

export async function registerSignDictionaryRoutes(
  app: FastifyInstance,
  ctx: RouteContext,
): Promise<void> {
  app.get('/api/sign-dictionary', async (request, reply) => {
    const parsedQuery = querySchema.safeParse(request.query);
    if (!parsedQuery.success) return reply.code(400).send({ error: 'invalid_query' });
    const { q = '' } = parsedQuery.data;
    const query = q.toLowerCase();
    const items = ctx.data.signDictionary
      .filter((entry) => matches(entry, query))
      .sort((left, right) => Number(exactMatch(right, query)) - Number(exactMatch(left, query)))
      .map((entry) => ({
        ...entry,
        descriptionStatus: entry.actionDescription ? 'recorded' : 'pending',
      }));

    return {
      source: ctx.data.signDictionarySource,
      query: q,
      count: items.length,
      items,
    };
  });

  // 词典线描图已下载到 data/sign-dictionary/images/，由网关直接提供，避免依赖外部站点
  app.get('/api/sign-dictionary/image/:file', async (request, reply) => {
    const parsedParams = imageParamsSchema.safeParse(request.params);
    if (!parsedParams.success) return reply.code(400).send({ error: 'invalid_image_name' });
    const { file } = parsedParams.data;
    const dir = join(ctx.config.root, 'data', 'sign-dictionary', 'images');
    try {
      const buf = await readFile(join(dir, basename(file)));
      const ext = file.split('.').pop() ?? 'png';
      return reply
        .header('content-type', IMAGE_MIME[ext] ?? 'application/octet-stream')
        .header('cache-control', 'public, max-age=86400')
        .send(buf);
    } catch {
      return reply.code(404).send({ error: 'image_not_found', file });
    }
  });
}
