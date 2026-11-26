/**
 * 把 MediaPipe 的 wasm 从 node_modules 复制到前端 public/wasm，
 * 并在缺失时提示模型文件如何获取。
 * 目的：演示现场不依赖 CDN。
 */
import { cpSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

const root = process.cwd();
const src = join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const dest = join(root, 'apps', 'frontend', 'public', 'wasm');
const model = join(root, 'apps', 'frontend', 'public', 'models', 'hand_landmarker.task');

if (!existsSync(src)) {
  console.error('找不到 @mediapipe/tasks-vision/wasm，请先 npm install');
  process.exit(1);
}

mkdirSync(dest, { recursive: true });
cpSync(src, dest, { recursive: true });
console.log(`wasm 已复制到 ${dest}`);

if (existsSync(model)) {
  const size = statSync(model).size;
  console.log(`hand_landmarker.task 已就位（${(size / 1024 / 1024).toFixed(1)} MB）`);
} else {
  mkdirSync(dirname(model), { recursive: true });
  console.warn(
    [
      '缺少手部关键点模型文件：',
      `  ${model}`,
      '请下载后放到该路径（约 7.8 MB）：',
      '  https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    ].join('\n'),
  );
}
