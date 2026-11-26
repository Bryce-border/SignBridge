<script setup lang="ts">
import type { TraceEntry } from '@/stores/trace';

defineProps<{ entries: TraceEntry[]; connected: boolean }>();

function time(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(
    d.getSeconds(),
  ).padStart(2, '0')}`;
}
</script>

<template>
  <div class="trace">
    <div class="head">
      <span class="badge" :class="connected ? 'ok' : 'warn'">
        {{ connected ? '实时状态已连接' : '状态推送已断开（翻译仍可用）' }}
      </span>
    </div>

    <div v-if="entries.length === 0" class="empty">
      这里会显示系统实际完成的模块阶段，不是模型的思考过程。
    </div>

    <ol v-else class="list">
      <li v-for="e in entries" :key="e.id" class="item">
        <span class="time mono">{{ time(e.at) }}</span>
        <span class="dot" :class="{ done: true }"></span>
        <div class="body">
          <span class="label">{{ e.label }}</span>
          <span class="msg">{{ e.message }}</span>
          <span v-if="e.detail?.ids?.length" class="ids mono">{{ e.detail.ids.join(', ') }}</span>
        </div>
      </li>
    </ol>
  </div>
</template>

<style scoped>
.trace {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  height: 100%;
}

.head {
  display: flex;
  justify-content: flex-end;
}

.list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.item {
  display: grid;
  grid-template-columns: 62px 10px 1fr;
  gap: 8px;
  align-items: start;
  font-size: 13px;
}

.time {
  color: var(--muted);
  font-size: 11px;
  padding-top: 2px;
}

.dot {
  width: 7px;
  height: 7px;
  margin-top: 6px;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 0 0 3px rgb(var(--accent-rgb) / 0.12);
}

.body {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.label {
  color: var(--text);
  font-weight: 500;
}

.msg {
  color: var(--muted);
  font-size: 12px;
  word-break: break-word;
}

.ids {
  color: var(--blue);
  font-size: 10.5px;
  opacity: 0.8;
  word-break: break-all;
}
</style>
