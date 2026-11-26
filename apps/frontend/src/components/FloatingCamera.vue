<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';

const props = defineProps<{ anchorBottom?: number }>();
const emit = defineEmits<{ close: [] }>();
const panel = ref<HTMLElement | null>(null);
const viewport = ref({ w: window.innerWidth, h: window.innerHeight });
const height = ref(250);
const width = ref(320);
const left = ref<number | null>(null);
const top = ref(props.anchorBottom === undefined ? 86 : props.anchorBottom + 10);
const margin = 8;
const key = 'signbridge:floating-camera:v1';
const clamp = (value: number, max: number, min: number = 0) => Math.min(Math.max(min, value), max);
const actualWidth = computed(() => clamp(width.value, Math.max(1, viewport.value.w - 2 * margin), 184));
const x = computed(() => clamp(left.value ?? viewport.value.w - actualWidth.value - 22,
  Math.max(margin, viewport.value.w - actualWidth.value - margin), margin));
const y = computed(() => clamp(top.value, Math.max(margin, viewport.value.h - height.value - margin), margin));
let gesture: { id: number; kind: 'move' | 'size'; sx: number; sy: number; x: number; y: number; w: number } | null = null;
let observer: ResizeObserver | null = null;

function resizeViewport() { viewport.value = { w: window.innerWidth, h: window.innerHeight }; }
function save() {
  try { localStorage.setItem(key, JSON.stringify({ left: left.value, top: top.value, width: width.value })); }
  catch { /* 布局存储不可用时仍可操作 */ }
}
function resizeTo(size: number) {
  width.value = clamp(size, Math.min(620, viewport.value.w - 2 * margin), 184);
}
function begin(e: PointerEvent, kind: 'move' | 'size') {
  if (!e.isPrimary || e.button !== 0 || gesture) return;
  const handle = e.currentTarget as HTMLElement;
  handle.focus({ preventScroll: true });
  handle.setPointerCapture(e.pointerId);
  gesture = { id: e.pointerId, kind, sx: e.clientX, sy: e.clientY, x: x.value, y: y.value, w: actualWidth.value };
  left.value = x.value;
  top.value = y.value;
}
function move(e: PointerEvent) {
  if (!gesture || gesture.id !== e.pointerId) return;
  const dx = e.clientX - gesture.sx;
  const dy = e.clientY - gesture.sy;
  if (gesture.kind === 'move') {
    left.value = clamp(gesture.x + dx, viewport.value.w - actualWidth.value - margin, margin);
    top.value = clamp(gesture.y + dy, viewport.value.h - height.value - margin, margin);
  } else {
    resizeTo(gesture.w + (Math.abs(dx) >= Math.abs(dy) ? dx : dy * 16 / 9));
  }
}
function finish(e: PointerEvent) {
  if (gesture?.id !== e.pointerId) return;
  gesture = null;
  save();
}
function keyMove(e: KeyboardEvent, kind: 'move' | 'size') {
  const step = e.shiftKey ? 48 : 16;
  const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
  const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
  if (!dx && !dy) return;
  e.preventDefault();
  if (kind === 'size') resizeTo(actualWidth.value + dx + dy);
  else {
    left.value = clamp(x.value + dx, viewport.value.w - actualWidth.value - margin, margin);
    top.value = clamp(y.value + dy, viewport.value.h - height.value - margin, margin);
  }
  save();
}
function restore() {
  width.value = 320;
  left.value = null;
  top.value = props.anchorBottom === undefined ? 86 : props.anchorBottom + 10;
  save();
}
onMounted(() => {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (raw && Number.isFinite(raw.width) && Number.isFinite(raw.top)) {
      width.value = clamp(raw.width, 620, 184);
      top.value = raw.top;
      left.value = Number.isFinite(raw.left) ? raw.left : null;
    }
  } catch { /* 使用默认位置 */ }
  observer = new ResizeObserver(() => { height.value = panel.value?.offsetHeight ?? 250; });
  if (panel.value) observer.observe(panel.value);
  window.addEventListener('resize', resizeViewport);
  void nextTick(() => panel.value?.focus({ preventScroll: true }));
});
onBeforeUnmount(() => {
  observer?.disconnect();
  window.removeEventListener('resize', resizeViewport);
});
</script>

<template>
  <Teleport to="body">
    <section id="sign-camera-window" ref="panel" class="camera-window" role="region"
      aria-label="手语摄像头浮窗" tabindex="-1" @keydown.esc.stop.prevent="emit('close')"
      :style="{ width: actualWidth + 'px', left: x + 'px', top: y + 'px' }">
      <header class="window-head">
        <button class="move" type="button" title="拖动或按方向键移动，双击恢复默认位置"
          aria-label="移动摄像头浮窗" @pointerdown.prevent="begin($event, 'move')" @pointermove="move"
          @pointerup="finish" @pointercancel="finish" @lostpointercapture="finish"
          @keydown="keyMove($event, 'move')" @dblclick="restore">
          <span class="grip" aria-hidden="true">⠿</span><span>手语摄像头</span>
        </button>
        <button class="close" type="button" title="关闭摄像头浮窗（Esc）"
          aria-label="关闭摄像头浮窗" @click="emit('close')">×</button>
      </header>
      <div class="window-view"><slot name="view" /></div>
      <div class="window-action"><slot name="action" /></div>
      <div class="window-details"><slot name="details" /></div>
      <button class="resize" type="button" title="拖动或按方向键缩放"
        aria-label="缩放摄像头浮窗" @pointerdown.prevent="begin($event, 'size')" @pointermove="move"
        @pointerup="finish" @pointercancel="finish" @lostpointercapture="finish"
        @keydown="keyMove($event, 'size')" />
    </section>
  </Teleport>
</template>

<style scoped>
.camera-window {
  position: fixed;
  z-index: 1000;
  container: camera / inline-size;
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - 16px);
  overflow: hidden;
  border: 2px solid var(--ink);
  background: var(--surface);
  color: var(--ink);
  box-shadow: 5px 5px 0 var(--ink);
}
.window-head { display: flex; flex: none; align-items: stretch; background: var(--ink); color: var(--bg); }
.move, .close { border: 0; color: inherit; background: transparent; }
.move { display: flex; gap: 8px; align-items: center; padding: 6px 10px; flex: 1; text-align: left; font-weight: 650; cursor: move; }
.close { width: 34px; font-size: 20px; }
.move, .resize { touch-action: none; user-select: none; }
.move:focus-visible, .close:focus-visible { outline: 2px solid var(--accent); outline-offset: -3px; }
.grip { font-size: 16px; opacity: .7; }
.window-view { min-height: 0; flex: 0 1 auto; overflow: hidden; background: var(--surface-2); }
.window-view :deep(.camera) { height: 100%; }
.window-view :deep(.stage) { max-height: 100%; border: 0; border-radius: 0; }
.window-action { flex: none; padding: 8px 21px 6px 8px; }
.window-details { padding: 0 20px 8px 9px; min-height: 0; overflow: auto; }
.resize { position: absolute; right: 0; bottom: 0; width: 20px; height: 20px; border: 0; cursor: nwse-resize;
  background: repeating-linear-gradient(135deg, transparent 0 3px, var(--ink) 3px 4.5px);
  clip-path: polygon(100% 0, 100% 100%, 0 100%); }
@container camera (max-width: 275px) {
  .window-view :deep(.ph-sub), .window-view :deep(.hud), .window-view :deep(.ring) { display: none; }
  .window-head .grip { display: none; }
}
@media (max-height: 380px) { .window-view :deep(.stage) { height: min(38dvh, 250px); } }
</style>
