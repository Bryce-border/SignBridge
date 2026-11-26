<script setup lang="ts">
import { computed } from 'vue';
import type { GlossToken } from '@signbridge/shared';

defineEmits<{ (e: 'remove', index: number): void }>();

const props = defineProps<{
  tokens: GlossToken[];
  /** 组句阶段允许逐词删除 */
  removable?: boolean;
  mode?: string;
  source?: string;
  modelId?: string;
  collecting?: boolean;
  /** 当前结果的可信度提示，例如"来自演示映射" */
  note?: string;
  /** 识别分不开时的备选词 */
  alternatives?: Array<{ gloss: string; distance?: number }>;
}>();

/** manual / manual / manual-input 这类重复值只留一个 */
const metaLine = computed(() => {
  const parts = [props.mode, props.source, props.modelId].filter((v): v is string => Boolean(v));
  const unique: string[] = [];
  for (const part of parts) {
    if (!unique.some((seen) => part.startsWith(seen) || seen.startsWith(part))) unique.push(part);
  }
  return unique.join(' · ');
});

function pct(v?: number): string {
  if (typeof v !== 'number') return '—';
  return `${Math.round(v * 100)}%`;
}

function tone(v?: number): string {
  if (typeof v !== 'number') return 'mid';
  if (v >= 0.75) return 'high';
  if (v >= 0.55) return 'mid';
  return 'low';
}
</script>

<template>
  <div class="gloss">
    <div v-if="collecting" class="collecting">
      <span class="pulse"></span> 检测到动作，正在分析…
    </div>

    <div v-if="tokens.length === 0 && !collecting" class="empty">
      还没有识别结果。启用摄像头比一个手势，或从下方手动选择词语。
    </div>

    <div v-else class="chips">
      <div v-for="(t, i) in tokens" :key="`${t.gloss}-${i}`" class="chip" :class="{ removable }">
        <div class="row">
          <span class="word">{{ t.gloss }}</span>
          <span class="conf" :class="tone(t.confidence)">{{ pct(t.confidence) }}</span>
        </div>
        <button v-if="removable" class="x" title="删掉这个词" @click="$emit('remove', i)">×</button>
        <div class="track">
          <i :style="{ width: `${Math.round((t.confidence ?? 0) * 100)}%` }" :class="tone(t.confidence)"></i>
        </div>
      </div>
    </div>

    <div v-if="alternatives && alternatives.length" class="alts">
      <span class="alts-label">也可能是</span>
      <span v-for="a in alternatives" :key="a.gloss" class="alt-chip">{{ a.gloss }}</span>
    </div>

    <div v-if="note" class="mapping-note">{{ note }}</div>

    <div v-if="tokens.length" class="meta mono">{{ metaLine }}</div>
  </div>
</template>

<style scoped>
.gloss {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.chip {
  position: relative;
  min-width: 108px;
  padding: 9px 11px;
  background: var(--panel-2);
  border: 2px solid var(--line);
}

.row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
}

.word {
  font-size: 17px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.conf {
  font-family: var(--mono);
  font-size: 11.5px;
}

.conf.high {
  color: var(--ink);
}
.conf.mid {
  color: var(--warn);
}
.conf.low {
  color: var(--danger);
}

.track {
  margin-top: 7px;
  height: 3px;
  background: rgb(var(--ink-rgb) / 0.08);
  overflow: hidden;
}

.track i {
  display: block;
  height: 100%;
  background: currentColor;
}

.track i.high {
  background: var(--accent);
}
.track i.mid {
  background: var(--warn);
}
.track i.low {
  background: var(--danger);
}

.meta {
  color: var(--muted);
  font-size: 11px;
}

.alts {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--muted);
}

.alts-label {
  color: var(--warn);
}

.alt-chip {
  padding: 2px 9px;
  border: 1px dashed rgb(var(--warn-rgb) / 0.45);
  color: var(--warn);
  font-size: 13px;
}

.alts-hint {
  font-size: 11px;
  opacity: 0.7;
}

.mapping-note {
  padding: 7px 10px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--warn);
  background: var(--warn-soft);
  border: 1px solid rgb(var(--warn-rgb) / 0.28);
}

.collecting {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--ink);
}

.pulse {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--accent);
  animation: pulse 1s infinite;
}

@keyframes pulse {
  0%,
  100% {
    opacity: 1;
    transform: scale(1);
  }
  50% {
    opacity: 0.35;
    transform: scale(0.7);
  }
}

.x {
  position: absolute;
  top: -6px;
  right: -6px;
  width: 18px;
  height: 18px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid var(--line-strong);
  background: var(--panel-3);
  color: var(--muted);
  font-size: 12px;
  line-height: 1;
  opacity: 0;
  transition: opacity 0.15s ease;
}

.chip.removable:hover .x, .chip.removable:focus-within .x {
  opacity: 1;
}
@media (hover: none) { .chip.removable .x { opacity: 1; } }
</style>
