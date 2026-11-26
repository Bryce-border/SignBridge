<script setup lang="ts">
import { computed, ref, watch } from 'vue';

const props = defineProps<{
  modelValue: number;
  min: number;
  max: number;
  defaultSize: number;
  orientation: 'vertical' | 'horizontal';
  label: string;
  controls: string;
  storageKey?: string;
  /** 当控制的面板在分隔条右侧或下方时，拖动方向与尺寸增减相反。 */
  reverse?: boolean;
}>();
const emit = defineEmits<{ 'update:modelValue': [size: number] }>();
const activePointer = ref<number | null>(null);
let startPosition = 0;
let startSize = 0;
let draggedSize = 0;

const limit = (size: number) => Math.max(props.min, Math.min(props.max, Math.round(size)));
const current = computed(() => limit(props.modelValue));
const direction = computed(() => props.reverse ? -1 : 1);
const axis = computed(() => props.orientation === 'vertical' ? '宽度' : '高度');

watch(() => props.storageKey, (key) => {
  if (!key) return;
  try {
    const saved = localStorage.getItem(key);
    if (saved !== null && saved.trim() && Number.isFinite(Number(saved)) && Number(saved) > 0) {
      emit('update:modelValue', Number(saved));
    }
  } catch { /* 无持久化存储时仍可拖动 */ }
}, { immediate: true });

function persist(size: number) {
  if (!props.storageKey) return;
  try { localStorage.setItem(props.storageKey, String(size)); } catch { /* 存储不可用 */ }
}

function setSize(size: number) {
  const next = limit(size);
  emit('update:modelValue', next);
  persist(next);
}

function resetSize() {
  emit('update:modelValue', props.defaultSize);
  persist(props.defaultSize);
}

function position(event: PointerEvent) {
  return props.orientation === 'vertical' ? event.clientX : event.clientY;
}

function start(event: PointerEvent) {
  if (activePointer.value !== null || !event.isPrimary || event.button !== 0) return;
  const handle = event.currentTarget as HTMLElement;
  handle.setPointerCapture(event.pointerId);
  handle.focus({ preventScroll: true });
  startPosition = position(event);
  draggedSize = startSize = current.value;
  activePointer.value = event.pointerId;
}

function move(event: PointerEvent) {
  if (activePointer.value !== event.pointerId) return;
  draggedSize = limit(startSize + (position(event) - startPosition) * direction.value);
  emit('update:modelValue', draggedSize);
}

function finish(event: PointerEvent) {
  if (activePointer.value !== event.pointerId) return;
  if (draggedSize !== startSize) persist(draggedSize);
  activePointer.value = null;
}

function onKey(event: KeyboardEvent) {
  const vertical = props.orientation === 'vertical';
  const step = (event.shiftKey ? 48 : 12) * direction.value;
  if (event.key === (vertical ? 'ArrowRight' : 'ArrowDown')) setSize(current.value + step);
  else if (event.key === (vertical ? 'ArrowLeft' : 'ArrowUp')) setSize(current.value - step);
  else if (event.key === 'Home') setSize(props.min);
  else if (event.key === 'End') setSize(props.max);
  else if (event.key === 'Enter') resetSize();
  else return;
  event.preventDefault();
}
</script>

<template>
  <div
    class="panel-divider"
    :class="[orientation, { dragging: activePointer !== null }]"
    role="separator"
    tabindex="0"
    :aria-label="label"
    :aria-controls="controls"
    :aria-orientation="orientation"
    :aria-valuemin="min"
    :aria-valuemax="max"
    :aria-valuenow="current"
    :aria-valuetext="`${axis} ${current} 像素`"
    :title="`${label}，方向键微调，双击或按回车恢复默认尺寸`"
    @pointerdown.prevent="start"
    @pointermove="move"
    @pointerup="finish"
    @pointercancel="finish"
    @lostpointercapture="finish"
    @dblclick="resetSize"
    @keydown="onKey"
  />
</template>

<style scoped>
.panel-divider {
  position: relative;
  display: grid;
  place-items: center;
  align-self: stretch;
  justify-self: stretch;
  min-height: 0;
  min-width: 0;
  touch-action: none;
  user-select: none;
}
.panel-divider::before,
.panel-divider::after {
  content: '';
  position: absolute;
  border-radius: 3px;
  background: var(--line);
}
.panel-divider::after { background: var(--line-strong); }
.vertical { cursor: col-resize; }
.vertical::before { width: 1px; height: 100%; }
.vertical::after { width: 4px; height: 32px; }
.horizontal { cursor: row-resize; }
.horizontal::before { width: 100%; height: 1px; }
.horizontal::after { width: 32px; height: 4px; }
.panel-divider:is(:hover, :focus-visible, .dragging)::after { background: var(--accent); }
.panel-divider:is(:hover, :focus-visible, .dragging) { background: var(--accent-soft); }
.panel-divider:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
</style>
