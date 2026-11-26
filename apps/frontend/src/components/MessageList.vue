<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import type { Message } from '@/stores/conversation';

const props = defineProps<{ messages: Message[] }>();
const box = ref<HTMLElement | null>(null);

watch(
  () => props.messages.length,
  async () => {
    await nextTick();
    if (box.value) box.value.scrollTop = box.value.scrollHeight;
  },
);

function time(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
</script>

<template>
  <div ref="box" class="list">
    <div v-if="messages.length === 0" class="empty">
      对话会出现在这里。左侧比手势，或者直接输入普通话说给对方看。
    </div>

    <div v-for="m in messages" :key="m.id" class="item" :class="m.role">
      <div class="bubble" :class="m.tone">
        <span class="text">{{ m.text }}</span>
        <div class="meta">
          <span class="who">
            {{ m.role === 'signer' ? '听障方（手语）' : m.role === 'staff' ? '健听方' : '系统' }}
          </span>
          <span v-if="m.source" class="src">{{ m.source }}</span>
          <span class="time mono">{{ time(m.at) }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow: auto;
  padding: 4px 2px;
  min-height: 0;
}

.item {
  display: flex;
}

.item.signer {
  justify-content: flex-end;
}

.signer .bubble {
  margin-left: auto;
  background: linear-gradient(180deg, rgb(var(--accent-rgb) / 0.16), rgb(var(--accent-rgb) / 0.07));
  border-color: rgb(var(--accent-rgb) / 0.28);
}

.item.system {
  justify-content: center;
}

.bubble {
  max-width: 82%;
  padding: 9px 13px;
  border-radius: 12px;
  background: var(--panel-2);
  border: 1px solid var(--line);
}

.system .bubble {
  background: transparent;
  border-style: dashed;
  max-width: 92%;
}

.bubble.warn {
  border-color: rgb(var(--warn-rgb) / 0.4);
  background: var(--warn-soft);
}

.text {
  font-size: 14.5px;
  line-height: 1.6;
  display: block;
  white-space: pre-wrap;
}

.meta {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 5px;
  font-size: 10.5px;
  color: var(--muted);
}

.who {
  color: var(--text-dim);
}

.src {
  padding: 0 5px;
  border-radius: 4px;
  border: 1px solid var(--line-strong);
}
</style>
