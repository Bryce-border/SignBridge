import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { SCENES } from '@signbridge/shared';
import type {
  CreateSessionResponse,
  ResetSessionResponse,
  Scene,
  SavedTranslation,
  SessionHistoryItem,
  SessionSnapshot,
  SessionTranscript,
} from '@signbridge/shared';
import {
  AgentError,
  createSession,
  deleteSession,
  getSession,
  readContext,
  recentTurns,
  sessionUsage,
  turnExecution,
  resetSession,
  switchScene,
} from '@signbridge/agent-service';
import type { RouteContext } from './types';

const createSchema = z.object({
  scene: z.enum(SCENES).optional(),
  clientId: z.string().max(64).optional(),
});

const patchSchema = z.object({ scene: z.enum(SCENES) });
const ownerSchema = z.object({ clientId: z.string().min(1).max(64) });

function snapshot(ctx: Pick<RouteContext, 'db'>, sessionId: string): SessionSnapshot {
  const session = getSession(ctx.db, sessionId);
  if (!session) throw new AgentError('SESSION_NOT_FOUND');
  const scene = session.scene as Scene;
  const context = readContext(ctx.db, sessionId, scene);

  const count = (table: string): number => {
    const row = ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n?: number };
    return row?.n ?? 0;
  };

  return {
    sessionId,
    usage: sessionUsage(ctx.db, sessionId),
    scene,
    context,
    recent: recentTurns(ctx.db, sessionId, 10),
    stats: {
      glosses: count('sign_gloss'),
      assets: count('sign_assets'),
      verifiedAssets: (
        ctx.db.prepare('SELECT COUNT(*) AS n FROM sign_assets WHERE verified = 1').get() as {
          n?: number;
        }
      ).n ?? 0,
      knowledge: count('scene_knowledge'),
    },
  };
}

export async function registerSessionRoutes(app: FastifyInstance, ctx: Pick<RouteContext, 'db'>): Promise<void> {
  app.get('/api/session/history', async (req): Promise<SessionHistoryItem[]> => {
    const { clientId } = ownerSchema.parse(req.query);
    const rows = ctx.db.prepare(`
      SELECT s.id AS sessionId,
        (SELECT content FROM conversations WHERE session_id = s.id AND role = 'user'
         ORDER BY created_at, rowid LIMIT 1) AS firstMessage,
        COALESCE((SELECT MAX(created_at) FROM conversations WHERE session_id = s.id), s.created_at) AS updatedAt
      FROM sessions s WHERE s.client_id = ?
      ORDER BY updatedAt DESC, s.rowid DESC
    `).all(clientId);
    return rows.map(({ sessionId, firstMessage, updatedAt }) => ({
      sessionId,
      title: firstMessage?.replace(/^\[(普通话|手语)\]\s*/u, '') || '新会话',
      updatedAt: updatedAt.replace(' ', 'T') + 'Z',
    }));
  });

  // 旧客户端只保存了当前会话 ID。只迁移它能提供的那一条未归属会话。
  app.post('/api/session/:id/claim', async (req) => {
    const { id } = req.params as { id: string };
    const { clientId } = ownerSchema.parse(req.body);
    const result = ctx.db.prepare(
      'UPDATE sessions SET client_id = ? WHERE id = ? AND (client_id IS NULL OR client_id = ?)',
    ).run(clientId, id, clientId);
    if (!result.changes) throw new AgentError('SESSION_NOT_FOUND');
    return { sessionId: id };
  });

  app.get('/api/session/:id/transcript', async (req): Promise<SessionTranscript> => {
    const { id } = req.params as { id: string };
    const { clientId } = ownerSchema.parse(req.query);
    if (!ctx.db.prepare('SELECT id FROM sessions WHERE id = ? AND client_id = ?').get(id, clientId)) {
      throw new AgentError('SESSION_NOT_FOUND');
    }
    const translations: Record<string, SavedTranslation> = {};
    const rows = ctx.db.prepare(
      'SELECT direction, trace_id, output_json, needs_confirmation FROM translation_results WHERE session_id = ?',
    ).all(id);
    for (const row of rows) {
      const output = JSON.parse(row.output_json);
      const execution = turnExecution(ctx.db, id, row.trace_id);
      if (execution) output.execution = execution;
      if (output.kind === 'confirm') {
        translations[row.trace_id] = { kind: 'confirm', text: output.chosen?.meaning ?? output.text, execution };
      } else if (row.direction === 'text2sign') {
        translations[row.trace_id] = { kind: 'text2sign', result: output };
      } else {
        translations[row.trace_id] = {
          kind: 'sign2text', result: output, pending: Boolean(row.needs_confirmation), source: output.source,
        };
      }
    }
    return { snapshot: snapshot(ctx, id), turns: recentTurns(ctx.db, id, -1), translations };
  });

  app.get('/api/session/:id/execution/:traceId', async (req) => {
    const { id, traceId } = req.params as { id: string; traceId: string };
    const { clientId } = ownerSchema.parse(req.query);
    if (!ctx.db.prepare('SELECT id FROM sessions WHERE id = ? AND client_id = ?').get(id, clientId)) {
      throw new AgentError('SESSION_NOT_FOUND');
    }
    return { execution: turnExecution(ctx.db, id, traceId) ?? null, usage: sessionUsage(ctx.db, id) };
  });

  app.post('/api/session', async (req): Promise<CreateSessionResponse> => {
    const body = createSchema.parse(req.body ?? {});
    const scene: Scene = body.scene ?? 'general';
    const sessionId = createSession(ctx.db, scene, body.clientId ?? null);
    return { sessionId, scene };
  });

  app.get('/api/session/:id', async (req): Promise<SessionSnapshot> => {
    const { id } = req.params as { id: string };
    return snapshot(ctx, id);
  });

  app.delete('/api/session/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { clientId } = ownerSchema.parse(req.query);
    deleteSession(ctx.db, id, clientId);
    return reply.code(204).send();
  });

  app.patch('/api/session/:id', async (req): Promise<SessionSnapshot> => {
    const { id } = req.params as { id: string };
    const body = patchSchema.parse(req.body ?? {});
    if (!getSession(ctx.db, id)) throw new AgentError('SESSION_NOT_FOUND');
    switchScene(ctx.db, id, body.scene);
    return snapshot(ctx, id);
  });

  app.post('/api/session/:id/reset', async (req): Promise<ResetSessionResponse> => {
    const { id } = req.params as { id: string };
    const session = getSession(ctx.db, id);
    if (!session) throw new AgentError('SESSION_NOT_FOUND');
    const cleared = resetSession(ctx.db, id);
    return { sessionId: id, scene: session.scene as Scene, cleared };
  });
}
