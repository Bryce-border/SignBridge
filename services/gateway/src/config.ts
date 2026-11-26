import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url)); // services/gateway/src
export const REPO_ROOT = resolve(HERE, '../../..');

export interface AppConfig {
  root: string;
  port: number;
  host: string;
  dbPath: string;
  logLevel: string;
  agentMode: 'inprocess' | 'http';
  agentHttpUrl: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const dbPath = env.DB_PATH ?? './var/signbridge.db';
  return {
    root: REPO_ROOT,
    port: Number(env.PORT ?? 8787),
    host: env.HOST ?? '0.0.0.0',
    dbPath: dbPath.startsWith('.') ? resolve(REPO_ROOT, dbPath) : dbPath,
    logLevel: env.LOG_LEVEL ?? 'info',
    agentMode: env.AGENT_MODE === 'http' ? 'http' : 'inprocess',
    agentHttpUrl: env.AGENT_HTTP_URL ?? 'http://localhost:8788',
  };
}
