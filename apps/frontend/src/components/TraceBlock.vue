<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { STAGE_LABELS } from '@signbridge/shared';
import type { AgentStage, CallStage, ExecutionStep } from '@signbridge/shared';
import type { Message } from '@/stores/conversation';
import type { TraceEntry } from '@/stores/trace';
import { durationLabel } from '@/services/turnMetrics';

const props = defineProps<{ steps?: TraceEntry[]; running?: boolean; message?: Message; dictionarySize?: number }>();
const open = ref(Boolean(props.running));
watch(() => props.running, (running) => { open.value = Boolean(running); });
const observed = computed<Array<ExecutionStep | TraceEntry>>(() =>
  props.message?.execution?.steps.length ? props.message.execution.steps : props.steps ?? props.message?.steps ?? []);
const ordered = computed(() => props.message?.dictionaryActions?.map((item) => item.gloss) ?? props.message?.glosses ?? []);
const lexicon = computed(() => props.message?.execution?.dictionarySize ?? (props.running ? props.dictionarySize : undefined));
const coverage = computed(() => {
  const message = props.message;
  if (!message || message.role !== 'staff' || !message.traceId) return '';
  if (!message.dictionaryActions?.length) return message.unmatched?.length ? '未覆盖' : '';
  return message.unmatched?.length ? '部分覆盖' : '全部覆盖';
});
const callNames: Record<CallStage, string> = {
  vision_preview: '视觉预览', vision_final: '视觉识别', vision_practice: '跟练识别', vision_replay: '同段复测', language: '语言整理',
  dictionary: '词库检索', confirmation: '用户确认', recognition: '接收手语', mt_translation: '文本翻译测试',
};
const stageNames: Record<string, string> = {
  dictionary_retrieved: '检索手语词库', recognition_received: '接收识别', context_loaded: '读取上下文',
  memory_retrieved: '检索对话', knowledge_retrieved: '检索知识', ambiguity_check: '歧义判断',
  awaiting_confirmation: '等待确认', translation_generated: '生成译文', context_updated: '更新上下文',
};
const llmLabels = {
  not_used: '未调用语言模型', ok: '语言模型完成', mock: '本地规则', timeout: '模型超时', invalid_output: '模型输出无效',
};
const degradation = computed(() => props.message?.degradation ?? props.message?.execution?.degradation);
const hasDetail = computed(() => observed.value.length || ordered.value.length || props.message?.source
  || props.message?.execution || props.message?.notice || props.message?.unmatched?.length
  || lexicon.value !== undefined || degradation.value || props.message?.contextUsed?.length
  || props.message?.evidence?.length || props.message?.rejectedConcepts?.length);

function clock(at: number) {
  return new Date(at).toLocaleTimeString('zh-CN', { hour12: false });
}
</script>

<template>
  <div class="trace-block">
    <button class="trace-switch" type="button" :aria-expanded="open" @click="open = !open">
      <span class="chevron" aria-hidden="true">{{ open ? '▾' : '▸' }}</span>
      <span>{{ running ? '正在执行' : '执行过程' }}</span>
      <span v-if="observed.length" class="step-count">{{ observed.length }} 步</span>
    </button>
    <div v-if="open" class="trace-details">
      <p v-if="!hasDetail" class="muted">{{ running ? '正在等待执行事件…' : '本轮没有保存执行明细。' }}</p>
      <dl class="facts">
        <template v-if="message?.source"><dt>输入来源</dt><dd>{{ message.source }}</dd></template>
        <template v-if="lexicon !== undefined"><dt>手语词库</dt><dd>{{ lexicon }} 个词条</dd></template>
        <template v-if="coverage"><dt>检索覆盖</dt><dd>{{ coverage }} · {{ message?.dictionaryActions?.length ?? 0 }} 个动作</dd></template>
        <template v-if="ordered.length"><dt>词序</dt><dd>{{ ordered.join(' / ') }}</dd></template>
        <template v-if="message?.unmatched?.length"><dt>未覆盖</dt><dd>{{ message.unmatched.join('、') }}</dd></template>
        <template v-if="message?.rejectedConcepts?.length"><dt>未采用概念</dt><dd>{{ message.rejectedConcepts.join('、') }}</dd></template>
        <template v-if="message?.contextUsed?.length"><dt>参考上下文</dt><dd>{{ message.contextUsed.join('、') }}</dd></template>
        <template v-if="message?.evidence?.length"><dt>依据</dt><dd>{{ message.evidence.map(e => e.title || e.id).join('、') }}</dd></template>
        <template v-if="degradation"><dt>语言处理</dt><dd>{{ llmLabels[degradation.llm] }}<span v-if="degradation.note"> · {{ degradation.note }}</span></dd></template>
        <template v-if="message?.notice && message.notice !== '日常词库暂未覆盖：' + (message.unmatched ?? []).join('、')"><dt>说明</dt><dd>{{ message.notice }}</dd></template>
      </dl>
      <ol v-if="observed.length" class="event-list" aria-label="实际执行阶段">
        <li v-for="(step, index) in observed" :key="index">
          <div class="event-head"><i aria-hidden="true"></i>{{ stageNames[step.stage] || STAGE_LABELS[step.stage as AgentStage] || step.stage }} <time>{{ clock(step.at) }}</time></div>
          <p>{{ step.message }}</p>
          <span v-if="step.detail?.ids?.length" class="muted">{{ step.detail.ids.join(' · ') }}</span>
        </li>
      </ol>
      <ul v-if="message?.execution?.calls.length" class="calls" aria-label="本轮调用统计">
        <li v-for="(call, index) in message.execution.calls" :key="index">
          <strong>{{ callNames[call.stage] }}</strong> {{ call.model }} · {{ durationLabel(call.durationMs) }}
          <span v-if="call.status === 'local'">本地处理 · 0 token</span>
          <span v-else>输入 {{ call.inputTokens ?? '未上报' }} · 输出 {{ call.outputTokens ?? '未上报' }} · 总计 {{ call.totalTokens ?? '未上报' }} token</span>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.trace-block { margin: 0 0 12px; min-width: 0; }
.trace-switch { display: inline-flex; align-items: center; gap: 6px; padding: 2px 6px 2px 0; border: 0; background: transparent; color: var(--text-dim); font-size: 12px; }
.trace-switch:hover { color: var(--ink); text-decoration: underline; }
.chevron { color: var(--ink); }
.step-count, .event-head time { font: 10px var(--mono); color: var(--muted); }
.trace-details { border-left: 2px solid var(--ink); margin: 7px 0 10px 4px; padding: 2px 0 2px 13px; color: var(--text-dim); font-size: 12px; overflow-wrap: anywhere; }
.trace-details p, .trace-details dl, .trace-details ol, .trace-details ul { margin: 0; }
.facts { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 4px 12px; }
.facts dt { color: var(--muted); }
.facts dd { margin: 0; color: var(--ink); }
.event-list, .calls { list-style: none; padding: 0; }
.event-list li, .calls li { margin-top: 10px; }
.event-head { display: flex; gap: 7px; align-items: center; font: 11px var(--mono); color: var(--ink); }
.event-head i { width: 5px; height: 5px; background: currentColor; }
.event-list p { margin-top: 3px; }
.calls { border-top: 1px dashed var(--line-strong); margin-top: 10px !important; }
.calls span { display: block; color: var(--muted); }
</style>
