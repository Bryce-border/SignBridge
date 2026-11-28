import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { SignDictionaryRecord } from '@signbridge/agent-service';
import type { RouteContext } from './types';

const querySchema = z.object({
  q: z.string().trim().max(40).optional(),
  category: z.string().trim().max(24).optional(),
  /** 词库扩到几百条后必须分页，否则一次请求就是几 MB */
  limit: z.coerce.number().int().min(1).max(200).default(60),
  offset: z.coerce.number().int().min(0).default(0),
});
const imageParamsSchema = z.object({ file: z.string().regex(/^[A-Za-z0-9._-]+\.(png|jpg|jpeg|webp)$/) });

/** daily-50 这类人工精选词条没有场景字段，用这个虚拟分类让它们也能被单独浏览 */
const UNCATEGORIZED = 'uncategorized';

const IMAGE_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

function matches(entry: SignDictionaryRecord, query: string): boolean {
  if (!query) return true;
  const terms = [entry.gloss, ...entry.aliases, entry.pinyin];
  return terms.some((term) => term.toLowerCase().includes(query));
}

function exactMatch(entry: SignDictionaryRecord, query: string): boolean {
  return [entry.gloss, ...entry.aliases].some((term) => term.toLowerCase() === query);
}

export async function registerSignDictionaryRoutes(
  app: FastifyInstance,
  ctx: RouteContext,
): Promise<void> {
  app.get('/api/sign-dictionary', async (request, reply) => {
    const parsedQuery = querySchema.safeParse(request.query);
    if (!parsedQuery.success) return reply.code(400).send({ error: 'invalid_query' });
    const { q = '', category, limit, offset } = parsedQuery.data;
    const query = q.toLowerCase();

    // 精确命中排前面，其余按词条名排，保证翻页时顺序稳定
    const matched = ctx.data.signDictionary
      .filter((entry) =>
        category
          ? category === UNCATEGORIZED
            ? !entry.category
            : entry.category === category
          : true,
      )
      .filter((entry) => matches(entry, query))
      .sort((left, right) => {
        const delta = Number(exactMatch(right, query)) - Number(exactMatch(left, query));
        return delta !== 0 ? delta : left.gloss.localeCompare(right.gloss, 'zh');
      });

    const page = matched.slice(offset, offset + limit).map((entry) => ({
      ...entry,
      descriptionStatus: entry.actionDescription ? 'recorded' : 'pending',
    }));

    const categoryCount = new Map<string, number>();
    let uncategorizedCount = 0;
    for (const entry of ctx.data.signDictionary) {
      if (!entry.category) {
        uncategorizedCount += 1;
        continue;
      }
      categoryCount.set(entry.category, (categoryCount.get(entry.category) ?? 0) + 1);
    }

    return {
      source: ctx.data.signDictionarySource,
      query: q,
      category: category ?? null,
      categories: [
        ...[...categoryCount.entries()].map(([key, count]) => ({ key, count })),
        ...(uncategorizedCount ? [{ key: UNCATEGORIZED, count: uncategorizedCount }] : []),
      ],
      libraryTotal: ctx.data.signDictionary.length,
      total: matched.length,
      count: page.length,
      offset,
      hasMore: offset + page.length < matched.length,
      items: page,
    };
  });

  /**
   * 轻量索引：对话里给识别到的词配线描图只需要这几个字段，
   * 不必把几百条动作说明整包拉下来。
   */
  app.get('/api/sign-dictionary/index', async () => ({
    count: ctx.data.signDictionary.length,
    items: ctx.data.signDictionary.map((entry) => ({
      gloss: entry.gloss,
      aliases: entry.aliases,
      imagePath: entry.imagePath,
      composedFrom: entry.composedFrom?.map((part) => ({
        gloss: part.gloss,
        imagePath: part.imagePath,
      })),
    })),
  }));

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
