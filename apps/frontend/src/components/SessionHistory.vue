<script setup lang="ts">
import { useSessionStore } from '@/stores/session';

const session = useSessionStore();
defineProps<{ collapsed?: boolean; drawer?: boolean }>();
const emit = defineEmits<{ select: []; toggle: [] }>();

async function select(id?: string) {
  try {
    const opened = id ? await session.open(id) : await session.create();
    if (opened) emit('select');
  } catch {
    // 会话 store 保留当前对话，并将请求错误显示在列表旁。
  }
}

async function retry() {
  if (session.ready) await session.refreshHistory();
  else await session.init().catch(() => {});
}

function activityTime(value: string) {
  const date = new Date(value);
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  return date.toLocaleString('zh-CN', sameDay
    ? { hour: '2-digit', minute: '2-digit', hour12: false }
    : { year: date.getFullYear() === today.getFullYear() ? undefined : 'numeric', month: 'numeric', day: 'numeric' });
}
</script>

<template>
  <section :class="['history', { compact: collapsed }]" aria-label="会话历史">
    <div class="side-head">
      <h2 v-if="!collapsed" class="side-title">会话历史</h2>
      <button class="collapse-btn" type="button" :aria-label="collapsed ? '展开会话历史' : '收起会话历史'"
        :title="collapsed ? '展开会话历史（[）' : '收起会话历史（[）'" :aria-expanded="!collapsed" aria-controls="session-history" @click="emit('toggle')">
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
          <path v-if="drawer" d="m4 4 8 8m0-8-8 8"/><template v-else><path d="M9.5 3.5 5 8l4.5 4.5"/><path d="M12.5 3.5 8 8l4.5 4.5" opacity=".4"/></template>
        </svg>
      </button>
    </div>
    <button class="new-btn new-session" type="button" aria-label="新建会话" title="新建会话"
      :disabled="session.switching || !session.ready" @click="select()"><i aria-hidden="true">+</i><span v-if="!collapsed">新建会话</span></button>
    <div class="side-scroll">
      <p v-if="session.historyError || session.error" class="history-error" role="status">
        <span v-if="!collapsed">{{ session.historyError || session.error }}</span>
        <button v-if="!session.ready || session.historyError" type="button" @click="retry">重试</button>
      </p>
      <div v-if="!collapsed" class="side-group-label"><span>最近</span><span>{{ session.history.length }}</span></div>
      <ul class="session-list">
        <li v-for="(item, i) in session.history" :key="item.sessionId">
          <button class="session-item history-item" type="button" :class="{active: item.sessionId === session.sessionId}"
            :title="item.title" :aria-label="item.title" :aria-current="item.sessionId === session.sessionId ? 'true' : undefined" @click="select(item.sessionId)">
            <template v-if="collapsed"><span class="session-index">{{ i + 1 }}</span></template>
            <span v-else class="session-main"><span class="session-name">{{ item.title }}</span><time class="session-meta" :datetime="item.updatedAt">{{ activityTime(item.updatedAt) }}</time></span>
          </button>
        </li>
      </ul>
    </div>
  </section>
</template>
<style scoped>
.history { display: flex; flex-direction: column; height: 100%; min-height: 0; background: var(--bg-elev); }
.side-title { font-weight: 600; font-size: 12px; }
.new-btn i { color: var(--ink); }
.new-btn:hover { background: var(--accent); border-color: var(--ink); }
.new-btn:disabled { opacity: .5; }
.session-item { grid-template-columns: minmax(0, 1fr); }
.history-error { margin: 6px; color: var(--danger); font-size: 12px; overflow-wrap: anywhere; }
.history-error button { text-decoration: underline; }
.compact .side-head, .compact .new-btn { justify-content: center; }
.compact .collapse-btn { transform: rotate(180deg); }
.compact .new-btn { margin-inline: 9px; }
.compact .session-item { padding-inline: 2px; text-align: center; min-height: 38px; }
.session-index { font: 12px var(--font-mono); }
</style>
