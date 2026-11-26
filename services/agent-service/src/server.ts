import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AgentError,
  createAgent,
  createLlmClient,
  llmConfigFromEnv,
  loadData,
  migrate,
  openDatabase,
  seedDatabase,
} from './index';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');

if (typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile(join(ROOT, '.env'));
  } catch {
    /* 没有 .env 用默认值 */
  }
}

const PORT = Number(process.env.AGENT_PORT ?? 8788);
const dbPath = (() => {
  const raw = process.env.DB_PATH ?? './var/signbridge.db';
  return raw.startsWith('.') ? resolve(ROOT, raw) : raw;
})();

const db = await openDatabase(dbPath);
migrate(db);
const data = loadData(ROOT);
seedDatabase(db, data);
const llm = createLlmClient(llmConfigFromEnv());
const agent = createAgent({ db, data, llm });

function readBody(req: import('node:http').IncomingMessage): Promise<unknown> {
  return new Promise((resolveBody, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        reject(new Error('请求体过大'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolveBody(body ? JSON.parse(body) : {});
      } catch (err) {
        reject(err as Error);
      }
    });
    req.on('error', reject);
  });
}

function send(res: import('node:http').ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(body);
}

const server = createServer(async (req, res) => {
  const url = req.url ?? '/';

  if (req.method === 'GET' && url === '/agent/health') {
    send(res, 200, { ok: true, mode: 'standalone', llm: llm.info() });
    return;
  }

  if (req.method !== 'POST') {
    send(res, 404, { code: 'NOT_FOUND', message: '未知路径' });
    return;
  }

  try {
    const body = (await readBody(req)) as Record<string, any>;

    if (url === '/agent/sign-to-text') {
      send(res, 200, await agent.signToText(body as never));
      return;
    }
    if (url === '/agent/text-to-sign') {
      send(res, 200, await agent.textToSign(body as never));
      return;
    }
    if (url === '/agent/confirm') {
      send(res, 200, await agent.confirmAnswer(body.sessionId, body.text, body.replyTo));
      return;
    }

    send(res, 404, { code: 'NOT_FOUND', message: '未知路径' });
  } catch (err) {
    if (err instanceof AgentError) {
      send(res, err.httpStatus, { code: err.code, message: err.message });
      return;
    }
    send(res, 500, { code: 'INTERNAL_ERROR', message: (err as Error).message });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`SignBridge agent-service 已启动 http://127.0.0.1:${PORT}`);
});
