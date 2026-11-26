<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import type { GlossImage } from '@/composables/useDictionaryImages';
import type { Message, PendingConfirmation } from '@/stores/conversation';
import type { TraceEntry } from '@/stores/trace';
import { durationLabel, tokenLabel } from '@/services/turnMetrics';
import ConfirmCard from './ConfirmCard.vue';
import DictionarySequence from './DictionarySequence.vue';
import TraceBlock from './TraceBlock.vue';

const props = defineProps<{
  messages: Message[]; pending: PendingConfirmation | null; busy: boolean;
  liveSteps: TraceEntry[]; glossImages: Record<string, GlossImage[]>; dictionarySize?: number;
}>();
type Suggestion = { mode: 'sign' | 'text'; words?: string[]; text?: string };
const emit = defineEmits<{ confirm: [text: string]; suggest: [value: Suggestion] }>();
const suggestions: Array<{ label: string; value: Suggestion }> = [
  { label: '我 + 爱 + 你', value: { mode: 'sign', words: ['我', '爱', '你'] } },
  { label: '谢谢 + 你们', value: { mode: 'sign', words: ['谢谢', '你们'] } },
  { label: '普通话 → 手语', value: { mode: 'text', text: '我要喝水' } },
];
const box = ref<HTMLElement>();
const following = ref(true);
const runStartId = ref(0);
const last = computed(() => props.messages.at(-1));
const rows = computed(() => {
  let number = 0;
  return props.messages.map((m) => ({
    m, number: m.role === 'system' && !m.traceId ? null : ++number,
  }));
});
watch(() => props.busy, (busy) => { if (busy) runStartId.value = last.value?.id ?? 0; }, { immediate: true, flush: 'sync' });
const staffWaiting = computed(() => props.busy && last.value?.role === 'staff' && !last.value.traceId && !last.value.failed);
const liveRow = computed(() => props.busy && !staffWaiting.value
  && !(last.value?.traceId && last.value.id > runStartId.value));

function alignScroll() {
  void nextTick(() => { if (box.value && following.value) box.value.scrollTop = box.value.scrollHeight; });
}
watch(() => props.messages[0]?.id, () => { following.value = true; alignScroll(); });
watch(() => [last.value?.id, last.value?.traceId, props.busy, props.pending], alignScroll);

function updateFollowing() {
  const el = box.value;
  if (el) following.value = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
}

function asTime(timestamp: number) {
  return new Date(timestamp).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' });
}

function textAnswer(message: Message) {
  if (message.failed) return '这次没能完成，请重试。';
  if (message.role === 'signer') return message.text;
  if (message.role === 'system') {
    return message.notice && message.text === message.notice
      ? '这次我还没看清你的意思，可以再比一次吗？'
      : message.text;
  }
  if (!message.traceId) return '';
  if (!message.dictionaryActions?.length) return '这句话我还没有对应的动作图。可以换个说法吗？';
  return message.unmatched?.length ? '我能示范下面这几个动作。' : '这句话可以这样比。';
}
</script>

<template>
  <div ref="box" class="stream" role="region" aria-label="会话记录" @scroll.passive="updateFollowing">
    <div v-if="!messages.length && !busy && !pending" class="empty">
      <span class="empty-mark" aria-hidden="true">
        <svg viewBox="0 0 48 48" fill="none"><path d="M6 31c6.5-14 29.5-14 36 0M6 31v7M42 31v7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M16 31.5v-6M24 31.5v-9M32 31.5v-6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity=".5"/></svg>
      </span>
      <h2>先说一句试试</h2>
      <p>选一组手语词，或在「普通话 → 手语」中输入一句话。完成的对话可以在会话历史中找到。</p>
      <div class="suggest">
        <button v-for="item in suggestions" :key="item.label" type="button" @click="emit('suggest', item.value)">{{ item.label }}</button>
      </div>
    </div>
    <div v-else class="chat-inner">
      <template v-for="{m, number} in rows" :key="m.id">
        <p v-if="number === null" class="system-note" role="status">{{ m.text }}</p>
        <article v-else class="round">
          <header class="round-head">轮次 {{ String(number).padStart(2, '0') }} · {{ asTime(m.at) }}</header>
          <div v-if="m.role === 'staff' || m.glosses?.length" class="msg-user">
            <div v-if="m.role === 'staff'" class="bubble">{{ m.text }}</div>
            <div v-else class="gloss-set" aria-label="输入的手语词">
              <span v-for="(word, i) in m.glosses" :key="i" class="gloss-chip">{{ word }}</span>
            </div>
          </div>
          <div v-if="m.role !== 'staff' || m.traceId || m.failed || (staffWaiting && last?.id === m.id)" class="msg-agent">
            <span class="agent-glyph" aria-label="灵语桥">
              <svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M2.5 13.5c2.8-6 12.2-6 15 0M2.5 13.5V16M17.5 13.5V16" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
            </span>
            <div class="agent-body">
              <TraceBlock :message="m" :steps="staffWaiting && last?.id === m.id ? liveSteps : m.steps"
                :dictionary-size="dictionarySize" :running="staffWaiting && last?.id === m.id" />
              <ConfirmCard v-if="pending && pending.traceId === m.traceId" :question="pending.question"
                :candidates="pending.candidates" :busy="busy" @confirm="emit('confirm', $event)" />
              <p v-else-if="textAnswer(m)" class="answer">{{ textAnswer(m) }}</p>
              <DictionarySequence v-if="m.traceId || m.role === 'signer'" :items="m.dictionaryActions ?? []"
                :glosses="m.glosses" :gloss-images="glossImages" variant="strip" />
              <footer v-if="m.traceId || m.failed || m.role === 'signer'" class="round-stats">
                <span>{{ tokenLabel(m.execution?.usage) }}</span>
                <span v-if="m.execution">耗时 {{ durationLabel(m.execution.durationMs) }}</span>
              </footer>
            </div>
          </div>
        </article>
      </template>
      <div v-if="liveRow" class="live-row"><TraceBlock :steps="liveSteps" :dictionary-size="dictionarySize" running /></div>
    </div>
  </div>
</template>

<style scoped>
.stream { flex: 1; min-width: 0; min-height: 0; overflow-y: auto; overflow-x: hidden; }
.chat-inner { width: min(100%, 880px); margin: 0 auto; padding: 26px clamp(16px, 3vw, 30px) 30px; }
.round { padding: 0 0 26px; margin: 0 0 26px; border-bottom: 1px dashed var(--ink); }
.round:last-child { border: 0; margin-bottom: 0; padding-bottom: 0; }
.round-head { display: flex; align-items: center; gap: 10px; margin-bottom: 16px; font: 10px var(--mono); letter-spacing: .12em; color: var(--muted); }
.round-head::after { content: ''; flex: 1; height: 1px; background: var(--ink); }
.msg-user { display: flex; flex-direction: column; align-items: flex-end; margin-bottom: 18px; }
.bubble { max-width: min(78%, 560px); padding: 11px 15px; background: var(--ink); color: var(--bg); border: 2px solid var(--ink); box-shadow: 4px 4px 0 var(--accent); font-size: 14.5px; line-height: 1.6; word-break: break-word; white-space: pre-wrap; }
.gloss-set { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; }
.gloss-chip { display: inline-flex; align-items: center; min-height: 30px; padding: 0 10px; border: 2px solid var(--ink); font-size: 12.5px; background: var(--panel); color: var(--ink); }
.msg-agent { display: flex; gap: 14px; align-items: flex-start; }
.agent-glyph { flex: none; width: 30px; height: 30px; display: grid; place-items: center; border: 1px solid var(--ink); border-radius: 50%; color: var(--ink); margin-top: 2px; }
.agent-glyph svg { width: 16px; height: 16px; }
.agent-body { flex: 1; min-width: 0; }
.answer { margin: 0; font-family: var(--font-display, 'Archivo Black', 'Arial Black', 'Microsoft YaHei', sans-serif); font-size: clamp(19px, 2.1vw, 25px); font-weight: 700; line-height: 1.5; letter-spacing: -.01em; color: var(--ink); overflow-wrap: anywhere; white-space: pre-wrap; }
.round-stats { display: flex; gap: 4px 12px; flex-wrap: wrap; justify-content: flex-end; margin-top: 12px; font: 10.5px/1.6 var(--mono); color: var(--muted); }
.system-note { font-size: 13px; color: var(--muted); }
.live-row { margin: 12px 0; }
.empty { min-height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 40px 20px; text-align: center; }
.empty-mark { display: grid; place-items: center; width: 84px; height: 84px; border: 1px solid var(--ink); border-radius: 50%; color: var(--ink); margin-bottom: 22px; }
.empty-mark svg { width: 44px; height: 44px; }
.empty h2 { margin: 0; font-family: var(--font-display, 'Arial Black', 'Microsoft YaHei', sans-serif); font-size: clamp(24px, 3vw, 34px); letter-spacing: -.03em; }
.empty p { margin: 12px 0 0; max-width: 44ch; font-size: 13.5px; line-height: 1.8; color: var(--muted); }
.suggest { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 26px; }
.suggest button { min-height: 38px; padding: 7px 14px; border: 2px solid var(--ink); background: var(--panel); color: var(--ink); font-size: 12.5px; }
.suggest button:hover { background: var(--accent); color: var(--accent-contrast); }
@container console (max-width: 620px) {
  .chat-inner { padding: 18px 14px 20px; }
  .msg-agent { gap: 9px; }
}
@container console (max-width: 400px) {
  .agent-glyph, .empty-mark { display: none; }
  .empty { padding: 14px; }
  .suggest { margin-top: 12px; }
}
@media (max-height: 500px) {
  .empty-mark, .empty p { display: none; }
  .empty { padding-block: 10px; }
  .suggest { margin-top: 8px; }
}
</style>
