import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import { ZodError } from 'zod';
import {
  AgentError,
  createAgent,
  createLlmClient,
  llmConfigFromEnv,
  loadData,
  migrate,
  openDatabase,
  seedDatabase,
} from '@signbridge/agent-service';
import type { ErrorCode } from '@signbridge/shared';
import { ERROR_HTTP, ERROR_MESSAGES } from '@signbridge/shared';
import { loadConfig } from './config';
import type { AppConfig } from './config';
import { createSessionHub } from './ws/sessionHub';
import { createAgentPort } from './clients/agentClient';
import type { RouteContext } from './routes/types';
import { registerHealthRoutes } from './routes/health';
import { registerSessionRoutes } from './routes/session';
import { registerTranslationRoutes } from './routes/translation';
import { registerVideoRecognitionRoutes } from './routes/videoRecognition';
import { registerConversationRoutes } from './routes/conversation';
import { registerDemoRoutes } from './routes/demo';
import { registerAssetRoutes } from './routes/assets';
import { registerRecordingRoutes } from './routes/recordings';
import { registerSignDictionaryRoutes } from './routes/signDictionary';

export interface BuildResult {
  app: FastifyInstance;
  config: AppConfig;
}

export async function buildServer(overrides: Partial<AppConfig> = {}): Promise<BuildResult> {
  const config: AppConfig = { ...loadConfig(), ...overrides };

  const app = Fastify({
    logger: { level: config.logLevel },
    bodyLimit: 3 * 1024 * 1024,
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) {
      reply.status(400).send({
        code: 'VALIDATION_ERROR',
        message: ERROR_MESSAGES.VALIDATION_ERROR,
        traceId: `e_${Date.now().toString(36)}`,
        details: err.issues,
      });
      return;
    }

    if (err instanceof AgentError) {
      reply.status(err.httpStatus).send({
        code: err.code,
        message: err.message || ERROR_MESSAGES[err.code as ErrorCode],
        traceId: `e_${Date.now().toString(36)}`,
      });
      return;
    }

    const anyErr = err as Error & { code?: string; httpStatus?: number };
    if (anyErr.httpStatus && anyErr.code) {
      reply.status(anyErr.httpStatus).send({
        code: anyErr.code,
        message: anyErr.message,
        traceId: `e_${Date.now().toString(36)}`,
      });
      return;
    }

    app.log.error(err);
    reply.status(500).send({
      code: 'INTERNAL_ERROR',
      message: ERROR_MESSAGES.INTERNAL_ERROR,
      traceId: `e_${Date.now().toString(36)}`,
    });
  });

  await app.register(cors, { origin: true });
  await app.register(websocket);

  mkdirSync(dirname(config.dbPath), { recursive: true });
  const db = await openDatabase(config.dbPath);
  migrate(db);
  const data = loadData(config.root);
  seedDatabase(db, data);

  const hub = createSessionHub();
  const llm = createLlmClient(llmConfigFromEnv());

  const agent =
    config.agentMode === 'inprocess'
      ? createAgent({
          db,
          data,
          llm,
          emit: (e) =>
            hub.broadcast(e.sessionId, {
              type: 'agent.stage',
              traceId: e.traceId,
              stage: e.stage,
              message: e.message,
              at: e.at,
              detail: e.detail,
            }),
        })
      : null;

  const ctx: RouteContext = {
    executionChanged: (sessionId, traceId) => hub.broadcast(sessionId, { type: 'execution.updated', traceId }),
    db,
    data,
    agent: createAgentPort(config, agent),
    config,
    llm: llm.info(),
    startedAt: Date.now(),
  };

  await registerHealthRoutes(app, ctx);
  await registerSessionRoutes(app, ctx);
  await registerTranslationRoutes(app, ctx);
  await registerVideoRecognitionRoutes(app, ctx);
  await registerConversationRoutes(app, ctx);
  await registerDemoRoutes(app, ctx);
  await registerAssetRoutes(app, ctx);
  await registerSignDictionaryRoutes(app, ctx);
  await registerRecordingRoutes(app, ctx);

  await app.register(async (instance) => {
    instance.get('/ws/session/:sessionId', { websocket: true }, (socket, request) => {
      const sessionId = (request.params as { sessionId: string }).sessionId;
      hub.add(sessionId, socket as never);

      try {
        socket.send(
          JSON.stringify({ type: 'hello', sessionId, serverTime: Date.now() }),
        );
      } catch {
        /* 客户端已断开 */
      }

      socket.on('close', () => hub.remove(sessionId, socket as never));
      socket.on('error', () => hub.remove(sessionId, socket as never));
    });
  });

  app.addHook('onClose', async () => {
    try {
      db.close();
    } catch {
      /* 忽略关闭异常 */
    }
  });

  void ERROR_HTTP;
  return { app, config };
}

