import type { FastifyInstance } from 'fastify';
import type { AgentPort } from '../clients/agentClient';
import type { AppConfig } from '../config';
import type { DataBundle, SqliteDb } from '@signbridge/agent-service';

export interface RouteContext {
  executionChanged?: (sessionId: string, traceId: string) => void;
  db: SqliteDb;
  data: DataBundle;
  agent: AgentPort;
  config: AppConfig;
  llm: { provider: string; model: string; configured: boolean };
  startedAt: number;
}

export type RouteRegistrar = (app: FastifyInstance, ctx: RouteContext) => void | Promise<void>;
