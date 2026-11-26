# SignBridge · 灵语桥

灵语桥提供两种面对面沟通方式。使用者可以对着摄像头比划手语，由系统对照动作词典识别词序并整理成中文；也可以输入普通话，由系统按顺序展示词库中的手语线描图。

## 本地启动

项目使用 Node.js 22 或更高版本、npm workspaces 和 SQLite。在项目根目录运行以下 PowerShell 命令。

```powershell
npm ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
npm run dev
```

打开 [沟通页](http://localhost:5173/app) 或 [摄像头浮窗](http://localhost:5173/app?camera=1)。展示首页在 `/`，手语词库在 `/dictionary`，一起学手语在 `/learn`。开发服务器将 `/api` 和 `/ws` 转发到 8787 端口的网关。

### 模型配置

| 用途 | 项目配置 | 行为 |
| --- | --- | --- |
| 摄像头识别与跟练 | 固定 `qwen3.8-omni-flash`。在根目录 `.env` 填写 `DASHSCOPE_API_KEY` 和对应地域的 `QWEN_BASE_URL` | 网关将按时间排列的 JPEG 帧和动作说明提交给模型，返回词序、候选和用量 |
| 手语词序整理成中文 | 示例配置为 `LLM_PROVIDER=openai`、`LLM_MODEL=deepseek-v4.1-flash`、`LLM_BASE_URL` 和 `LLM_API_KEY` | 语言模型接收词序和上下文。使用本地规则整理时，执行记录标明降级状态 |
| 普通话检索动作图 | 综合沟通页使用本地词库 | 按输入顺序匹配词条、别名和复合词的组成动作，本轮检索计 0 token |

两个服务地址完全相同且同一密钥具备所需权限时，可只设置 `LLM_API_KEY` 供两条链路使用。修改环境配置后重启网关。只体验本地词库和文字查图可以直接启动；使用浏览器本地动作模板时运行 `npm run setup:cv` 检查 MediaPipe 资源。完整配置见 [.env.example](.env.example)。

## 试一次完整的沟通

- **手语转中文**　打开摄像头浮窗，点「开始手语识别」。让手指、运动方向和动作结尾入镜，再点「说完了，翻译」。也可以用 `Alt + Shift + S` 开始和提交。预览和最终识别均使用 Flash。遇到「去／你／你好」这类易混词时，系统会核对模型报告的手形和后续动作，线索不足会提示重比。
- **普通话转动作图**　输入「我要喝水」，可以看到「我 → 要 → 喝水」三组、四张线描图。输入含缺词的句子，可在折叠的「执行过程」查看命中词和未覆盖的文字。
- **一起学手语**　支持看图选词、句子排序和摄像头跟练。摄像头练习按目标词序与识别词序的编辑距离评分，无法确认的片段不计分。[学习补词清单](apps/frontend/public/learning/填写说明.md)
- **会话历史**　从左侧重开旧对话，或点击该行的垃圾桶并确认删除。删除当前会话后会进入最近的剩余会话；删完最后一条会新建空白会话。每轮显示用量和耗时，会话底部显示累计用量。

## 代码和数据

| 位置 | 内容 |
| --- | --- |
| `apps/frontend/` | Vue 界面、摄像头、练习页，设计令牌在 `src/styles/tokens.css` |
| `services/gateway/`、`services/agent-service/` | HTTP / WebSocket 网关、视觉调用、翻译和会话持久化 |
| `packages/shared/` | 前后端共用请求校验、类型和执行记录 |
| `data/sign-dictionary/` | 50 个日常词条和 56 张线描图，含来源、动作阶段和复核状态 |
| `CSL数据集/`、`scripts/csl/` | 连续手语视频、标注整理、训练与评估 |
| `var/` | 本机数据库、训练权重、清单和评估报告 |

增加日常识别词改 `data/sign-dictionary/daily-50.json`，补学习用图放 `data/sign-dictionary/images/`。摄像头分段识别、易混词验收与 CSL 接入顺序记录在本地开发文档中。

## 开发验证

```powershell
npm test
npm run typecheck
npm run validate:data
npm run build
```

`npm run dev:web` 和 `npm run dev:server` 可分别启动前端与网关。Agent 默认与网关同进程。选择独立服务时，设置 `AGENT_MODE=http` 和 `AGENT_HTTP_URL`，另开终端运行 `npm run agent:serve`。

## 连续手语实验

CE-CSL 已导入 5,988 条标注。本机已带视频的子集为训练 8 段、验证 2 段、测试 2 段。首轮 CPU 基线在两段验证视频上输出空序列，12 个参考词全部漏识，词错误率（WER）为 100%。这项结果用于定位数据和训练缺口，真人摄像头识别效果需要另行测量。复现脚本见 `scripts/csl/`，数据准备说明见本地 `CSL数据集/README.md`。
