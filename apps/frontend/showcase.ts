import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

const directory = fileURLToPath(new URL('./showcase/', import.meta.url));
const styleDirectory = fileURLToPath(new URL('./src/styles/', import.meta.url));

// 落地页资源放在本包内。目录缺失时插件整体跳过，
// 构建与开发仍可正常进行，只是没有展示页和它带来的字体。
const enabled = existsSync(join(directory, 'index.html'));

const require = createRequire(import.meta.url);
const fonts = [
  { family: 'Archivo Black', slug: 'archivo-black' },
  { family: 'Fraunces', slug: 'fraunces' },
  { family: 'IBM Plex Mono', slug: 'ibm-plex-mono' },
];
const fontAssets = new Map<string, string>();
for (const { slug } of fonts) {
  const font = require.resolve(`@fontsource/${slug}/files/${slug}-latin-400-normal.woff2`);
  fontAssets.set(`fonts/${slug}.woff2`, font);
  fontAssets.set(`fonts/${slug}-LICENSE.txt`, join(dirname(dirname(font)), 'LICENSE'));
}
const fontCss = fonts.map(({ family, slug }) =>
  `@font-face { font-family: "${family}"; font-style: normal; font-weight: 400; font-display: swap; src: url("./fonts/${slug}.woff2") format("woff2"); }`
).join('\n');
const files = [
  'index.html', 'fonts.css', ...fontAssets.keys(), 'styles/tokens.css', 'styles/landing.css', 'scripts/landing.js',
  ...Array.from({ length: 6 }, (_, index) => `assets/photos/p${index + 1}.jpg`),
];
const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

async function content(name: string) {
  if (name === 'fonts.css') return fontCss;
  // 设计令牌只有一份，落地页和应用共用 src/styles/tokens.css
  if (name === 'styles/tokens.css') return readFile(join(styleDirectory, 'tokens.css'));
  const bytes = await readFile(fontAssets.get(name) ?? join(directory, name));
  if (name !== 'index.html') return bytes;
  return bytes.toString('utf8')
    .replace('<link rel="preconnect" href="https://cdn.jsdelivr.net" crossorigin>', '<link rel="stylesheet" href="fonts.css">')
    .replace(/<link rel="stylesheet" href="https:\/\/cdn\.jsdelivr\.net[^"]*">\r?\n/g, '')
    .replaceAll('href="app.html"', 'href="/app"')
    .replace('所有对话保存在你的浏览器本地。', '可从会话历史重新打开对话与动作图。')
    .replace('无需登录 · 不写入服务器 · 可随时删除每一轮', '无需登录 · 对话保存在本机服务 · 按浏览器归集');
}

// 只发布展示页使用的资源。体验入口使用真实 Vue 应用和网关。
export function showcaseLanding(): Plugin {
  if (!enabled) return { name: 'signbridge-showcase-landing' };
  return {
    name: 'signbridge-showcase-landing',
    transformIndexHtml() {
      return [{ tag: 'link', attrs: { rel: 'stylesheet', href: '/showcase/fonts.css' }, injectTo: 'head' }];
    },
    configureServer(server) {
      server.middlewares.use('/showcase', async (req, res, next) => {
        const path = req.url?.split('?')[0];
        const name = path === '/' ? 'index.html' : path?.slice(1);
        if (!name || !files.includes(name)) return next();
        try {
          res.setHeader('Content-Type', mime[extname(name)]);
          res.end(await content(name));
        } catch (error) { next(error); }
      });
    },
    async generateBundle() {
      for (const name of files) {
        this.emitFile({ type: 'asset', fileName: 'showcase/' + name, source: await content(name) });
      }
    },
  };
}
