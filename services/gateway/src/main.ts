import { join } from 'node:path';
import { REPO_ROOT } from './config';

if (typeof process.loadEnvFile === 'function') {
  try {
    process.loadEnvFile(join(REPO_ROOT, '.env'));
  } catch {
    /* 没有 .env 就按默认配置跑 */
  }
}

const { buildServer } = await import('./server');
const { app, config } = await buildServer();

try {
  await app.listen({ port: config.port, host: config.host });
  app.log.info(
    `SignBridge gateway 已启动 http://localhost:${config.port}（agent 模式：${config.agentMode}）`,
  );
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
