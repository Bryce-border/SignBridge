<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import type { SessionHistoryItem } from '@signbridge/shared';
import { useSessionStore } from '@/stores/session';

const session = useSessionStore();
defineProps<{ collapsed?: boolean; drawer?: boolean }>();
const emit = defineEmits<{ select: []; toggle: [] }>();
const confirmDialog = ref<HTMLDialogElement | null>(null);
const historyList = ref<HTMLUListElement | null>(null);
const pendingDelete = ref<SessionHistoryItem | null>(null);
const deleteError = ref('');
const historyBusy = computed(() => session.switching || !!session.deletingId);

async function askDelete(item: SessionHistoryItem) {
  pendingDelete.value = item;
  deleteError.value = '';
  await nextTick();
  confirmDialog.value?.showModal();
}

async function confirmDelete() {
  const item = pendingDelete.value;
  if (!item || historyBusy.value) return;
  confirmDialog.value?.close();
  try {
    await session.remove(item.sessionId);
    await nextTick();
    if (document.activeElement === document.body) historyList.value?.querySelector<HTMLButtonElement>('[aria-current="true"]')?.focus();
  } catch (err) {
    deleteError.value = (session.history.some(row => row.sessionId === item.sessionId) ? '删除失败。' : '会话已删除，切换失败。') +
      (err instanceof Error ? err.message : '请重试。');
  }
}

async function select(id?: string) {
  deleteError.value = '';
  try {
    const opened = id ? await session.open(id) : await session.create();
    if (opened) emit('select');
  } catch {
    // 会话 store 保留当前对话，并将请求错误显示在列表旁。
  }
}

async function retry() {
  deleteError.value = '';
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
      :disabled="historyBusy || !session.ready" @click="select()"><i aria-hidden="true">+</i><span v-if="!collapsed">新建会话</span></button>
    <div class="side-scroll">
      <p v-if="deleteError || session.historyError || session.error" class="history-error" role="status">
        <span v-if="!collapsed">{{ deleteError || session.historyError || session.error }}</span>
        <button v-if="!session.ready || session.historyError" type="button" @click="retry">重试</button>
      </p>
      <div v-if="!collapsed" class="side-group-label"><span>最近</span><span>{{ session.history.length }}</span></div>
      <ul ref="historyList" class="session-list">
        <li v-for="(item, i) in session.history" :key="item.sessionId" class="session-item" :class="{active: item.sessionId === session.sessionId}">
          <button class="session-main history-item" type="button" :disabled="!!session.deletingId"
            :title="item.title" :aria-label="item.title" :aria-current="item.sessionId === session.sessionId ? 'true' : undefined" @click="select(item.sessionId)">
            <span v-if="collapsed" class="session-index">{{ i + 1 }}</span>
            <template v-else><span class="session-name">{{ item.title }}</span><time class="session-meta" :datetime="item.updatedAt">{{ activityTime(item.updatedAt) }}</time></template>
          </button>
          <button v-if="!collapsed" type="button" class="session-del" :aria-label="'删除会话 ' + item.title" title="删除会话"
            :disabled="historyBusy" @click="askDelete(item)">
            <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.5 4.5h9M6.5 4.5V3h3v1.5M5 4.5l.6 8h4.8l.6-8"
              stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" /></svg>
          </button>
        </li>
      </ul>
    </div>
    <dialog ref="confirmDialog" class="delete-dialog" aria-labelledby="delete-session-title" aria-describedby="delete-session-description"
      @close="pendingDelete = null">
      <h2 id="delete-session-title">删除会话？</h2>
      <p id="delete-session-description">「{{ pendingDelete?.title }}」中的对话和调用记录将被永久删除。</p>
      <div class="dialog-actions">
        <button class="btn" type="button" autofocus @click="confirmDialog?.close()">取消</button>
        <button class="btn confirm-delete" type="button" @click="confirmDelete">确认删除</button>
      </div>
    </dialog>
  </section>
</template>
<style scoped>
.history { display: flex; flex-direction: column; height: 100%; min-height: 0; background: var(--bg-elev); }
.side-head, .side-group-label { display: flex; align-items: center; justify-content: space-between; }
.side-head { padding: 16px 14px 10px; }
.side-title, .side-group-label, .session-meta { color: var(--muted); font-family: var(--font-mono); }
.side-group-label { padding: 8px; font-size: 10px; letter-spacing: .13em; }
.collapse-btn, .session-del { display: grid; place-items: center; }
.collapse-btn { border: 1px solid var(--line); width: 34px; height: 34px; }
.collapse-btn:hover { color: var(--bg); background: var(--ink); }
.collapse-btn svg, .session-del svg { width: 15px; height: 15px; }
.new-btn { display: flex; align-items: center; gap: 10px; margin: 4px 14px 14px; padding: 10px 12px; min-height: 44px; border: 1px dashed var(--line); font-size: 13px; }
.new-btn i, .new-btn em { font-style: normal; }
.side-scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 0 8px 8px; }
.session-list { display: grid; gap: 2px; }
.session-item { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 6px; padding-inline: 12px 10px; border: 1px solid transparent; border-left-width: 2px; }
.session-item:hover { background: var(--surface-2); }
.session-item.active { border-color: var(--line); background: var(--surface); }
.history-item { min-width: 0; text-align: left; padding-inline: 0; }
.session-name, .session-meta { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.session-name { font-size: 13px; font-weight: 500; }
.session-meta { margin-top: 3px; font-size: 10px; }
.session-del { width: 30px; height: 30px; opacity: 0; color: var(--muted); }
.session-item:hover .session-del, .session-item:focus-within .session-del { opacity: 1; }
.session-del:hover { background: var(--danger-soft); color: var(--danger); }
.side-title { font-weight: 600; font-size: 12px; }
.new-btn i { color: var(--ink); }
.new-btn:hover { background: var(--accent); border-color: var(--ink); }
.new-btn:disabled { opacity: .5; }
.session-item { padding-block: 0; }
.history-item { padding-block: 10px; }
.compact .session-item { grid-template-columns: minmax(0, 1fr); }
.compact .history-item { text-align: center; }
@media (hover: none) { .session-del { opacity: 1; } }
.delete-dialog { box-sizing: border-box; margin: auto; width: min(360px, calc(100vw - 32px)); border: 2px solid var(--ink); padding: 20px; background: var(--surface); color: var(--ink); box-shadow: var(--shadow-1); }
.delete-dialog::backdrop { background: rgba(0,0,0,.42); }
.delete-dialog h2 { margin: 0; font-size: 18px; }
.delete-dialog p { margin: 12px 0 18px; font-size: 14px; overflow-wrap: anywhere; max-height: 40dvh; overflow: auto; }
.dialog-actions { display: flex; justify-content: flex-end; gap: 8px; }
.confirm-delete { background: var(--danger); color: white; }
.history-error { margin: 6px; color: var(--danger); font-size: 12px; overflow-wrap: anywhere; }
.history-error button { text-decoration: underline; }
.compact .side-head, .compact .new-btn { justify-content: center; }
.compact .collapse-btn { transform: rotate(180deg); }
.compact .new-btn { margin-inline: 9px; }
.compact .session-item { padding-inline: 2px; text-align: center; min-height: 38px; }
.session-index { font: 12px var(--font-mono); }
</style>
