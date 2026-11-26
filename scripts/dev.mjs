import { spawn } from 'node:child_process';

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const children = [];
let exiting = false;

function run(name, color, args) {
  const child = spawn(npmCmd, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: process.env,
    shell: process.platform === 'win32',
  });

  const prefix = `\u001b[${color}m[${name}]\u001b[0m`;
  const forward = (stream, target) => {
    let buffer = '';
    stream.on('data', (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) target.write(`${prefix} ${line}\n`);
    });
  };

  forward(child.stdout, process.stdout);
  forward(child.stderr, process.stderr);

  child.on('exit', (code) => {
    if (exiting) return;
    console.log(`${prefix} 进程退出（code=${code}），停止其余进程`);
    shutdown(code ?? 0);
  });

  children.push(child);
  return child;
}

function shutdown(code) {
  if (exiting) return;
  exiting = true;
  for (const child of children) {
    try {
      child.kill();
    } catch {
      /* ignore */
    }
  }
  setTimeout(() => process.exit(code), 200);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

console.log('启动 SignBridge：前端 http://localhost:5173 ，网关 http://localhost:8787');
run('web', '36', ['--workspace', '@signbridge/frontend', 'run', 'dev']);
run('api', '32', ['--workspace', '@signbridge/gateway', 'run', 'dev']);
