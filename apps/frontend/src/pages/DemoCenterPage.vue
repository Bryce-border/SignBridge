<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { SCENE_LABELS, SOURCE_LABELS } from '@signbridge/shared';
import type { DemoScript, SignToTextResponse, TextToSignResponse } from '@signbridge/shared';
import { api, ApiRequestError } from '@/services/api';
import { useSessionStore } from '@/stores/session';
import { useConversationStore } from '@/stores/conversation';

const session = useSessionStore();
const conv = useConversationStore();

const scripts = ref<DemoScript[]>([]);
const runningId = ref<string | null>(null);
const error = ref<string | null>(null);
const lastRun = ref<{ id: string; sign?: SignToTextResponse; text?: TextToSignResponse } | null>(null);

const acts = computed(() => {
  const map = new Map<number, DemoScript[]>();
  for (const s of scripts.value) {
    const list = map.get(s.act) ?? [];
    list.push(s);
    map.set(s.act, list);
  }
  return [...map.entries()].sort((a, b) => a[0] - b[0]);
});

const actTitles: Record<number, string> = {
  1: '第一幕 · 看见手势',
  2: '第二幕 · 理解表达',
  3: '第三幕 · 双向表达',
};

async function load() {
  try {
    const res = await api.demos();
    scripts.value = res.scripts;
  } catch (err) {
    error.value = (err as Error).message;
  }
}

async function run(script: DemoScript) {
  if (!session.sessionId || runningId.value) return;
  runningId.value = script.id;
  error.value = null;

  try {
    if (script.scene !== session.scene) {
      await session.setScene(script.scene);
    }

    if (script.kind === 'sign' && script.recognition) {
      const res = await api.signToText(session.sessionId, {
        ...script.recognition,
        sessionId: session.sessionId,
      });
      conv.applySignResult(res, SOURCE_LABELS.demo);
      lastRun.value = { id: script.id, sign: res };
    } else if (script.kind === 'text' && script.text) {
      conv.addStaff(script.text, '演示输入');
      const res = await api.textToSign(session.sessionId, script.text);
      conv.applyTextToSign(res);
      lastRun.value = { id: script.id, text: res };
    }

    await session.refresh();
  } catch (err) {
    error.value = err instanceof ApiRequestError ? err.message : (err as Error).message;
  } finally {
    runningId.value = null;
  }
}

onMounted(async () => {
  await session.init();
  await load();
});
</script>

<template>
  <div class="page">
    <header class="head">
      <div>
        <h2>演示中心</h2>
        <p>三幕脚本，按顺序点即可复现完整链路。没有摄像头也能演。</p>
      </div>
      <RouterLink to="/" class="btn">回到沟通页</RouterLink>
    </header>

    <div class="warn-bar">
      这里的每一条输入都是<b>演示样例</b>，来源在响应与 UI 中均标记为「演示样例（非实时）」，不会被说成实时识别结果。
    </div>

    <div v-if="error" class="error">{{ error }}</div>

    <section v-for="[act, list] in acts" :key="act" class="act">
      <h3>{{ actTitles[act] ?? `第 ${act} 幕` }}</h3>
      <div class="cards">
        <article v-for="s in list" :key="s.id" class="card">
          <div class="card-top">
            <span class="badge demo">演示样例</span>
            <span class="badge">{{ SCENE_LABELS[s.scene] }}</span>
          </div>
          <h4>{{ s.title }}</h4>
          <p class="desc">{{ s.description }}</p>

          <div class="expect">
            <span class="expect-label">看点</span>
            <span>{{ s.expect }}</span>
          </div>

          <code v-if="s.recognition" class="code mono">
            {{ s.recognition.glossSequence.map((g) => `${g.gloss} ${Math.round((g.confidence ?? 0) * 100)}%`).join(' · ') }}
          </code>
          <code v-else class="code mono">{{ s.text }}</code>

          <button class="btn primary run" :disabled="runningId === s.id" @click="run(s)">
            {{ runningId === s.id ? '执行中…' : '运行这一步' }}
          </button>

          <div v-if="lastRun?.id === s.id && lastRun.sign" class="result">
            <div class="r-row">
              <span class="badge" :class="lastRun.sign.status === 'success' ? 'ok' : 'warn'">
                {{ lastRun.sign.status }}
              </span>
              <span class="r-text">{{ lastRun.sign.translation ?? lastRun.sign.confirmationQuestion }}</span>
            </div>
            <p v-if="lastRun.sign.candidates.length > 1" class="r-cands">
              候选：{{ lastRun.sign.candidates.map((c) => c.meaning).join(' / ') }}
            </p>
          </div>

          <div v-if="lastRun?.id === s.id && lastRun.text" class="result">
            <div class="r-row">
              <span class="badge" :class="lastRun.text.signPlan.status === 'complete' ? 'ok' : 'warn'">
                {{ lastRun.text.signPlan.status }}
              </span>
              <span class="r-text">
                {{
                  lastRun.text.signPlan.actions.map((a) => a.concept).join(' → ') ||
                  lastRun.text.notice
                }}
              </span>
            </div>
          </div>
        </article>
      </div>
    </section>

    <div class="foot">
      <p>
        第二幕的四条建议按顺序点：先「一个 Gloss 两种解释」→「换到校园」→「低置信度」→「先把科室定下来」→「省略主语」。
        上下文是逐轮累积的，跳着点会看到不同的结果，这也是要展示的东西。
      </p>
    </div>
  </div>
</template>

<style scoped>
.page {
  padding: 16px 18px 40px;
  height: 100%;
  overflow: auto;
}

.head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.head h2 {
  margin: 0;
  font-size: 22px;
  font-weight: 650;
  letter-spacing: -0.01em;
}

.head p {
  margin: 4px 0 0;
  font-size: 12.5px;
  color: var(--muted);
}

.warn-bar {
  margin: 14px 0 4px;
  padding: 10px 14px;
  border-radius: 10px;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--warn);
  background: var(--warn-soft);
  border: 1px solid rgb(var(--warn-rgb) / 0.28);
}

.warn-bar b {
  color: var(--warn);
}

.error {
  margin-top: 12px;
  padding: 10px 14px;
  border-radius: 10px;
  color: var(--danger);
  background: var(--danger-soft);
  border: 1px solid rgb(var(--danger-rgb) / 0.3);
  font-size: 13px;
}

.act {
  margin-top: 22px;
}

.act h3 {
  margin: 0 0 10px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-dim);
  letter-spacing: 0.04em;
}

.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: 12px;
}

.card {
  padding: 14px;
  border-radius: 12px;
  border: 1px solid var(--line);
  background: var(--panel);
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.card-top {
  display: flex;
  gap: 6px;
}

.card h4 {
  margin: 0;
  font-size: 14.5px;
  font-weight: 600;
}

.desc {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.65;
  color: var(--text-dim);
}

.expect {
  display: flex;
  gap: 8px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--muted);
  padding: 8px 10px;
  border-radius: 8px;
  background: rgb(var(--ink-rgb) / 0.028);
  border: 1px dashed var(--line);
}

.expect-label {
  flex: 0 0 auto;
  color: var(--accent);
}

.code {
  display: block;
  padding: 7px 9px;
  border-radius: 7px;
  background: var(--panel-2);
  border: 1px solid var(--line);
  color: var(--text-dim);
  font-size: 11.5px;
  word-break: break-all;
}

.run {
  align-self: flex-start;
}

.result {
  margin-top: 4px;
  padding-top: 10px;
  border-top: 1px dashed var(--line);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.r-row {
  display: flex;
  gap: 8px;
  align-items: baseline;
}

.r-text {
  font-size: 14px;
  line-height: 1.5;
}

.r-cands {
  margin: 0;
  font-size: 11.5px;
  color: var(--muted);
}

.foot {
  margin-top: 26px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
  font-size: 12px;
  line-height: 1.8;
  color: var(--muted);
  max-width: 900px;
}
</style>
