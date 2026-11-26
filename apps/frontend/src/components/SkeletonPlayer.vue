<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { HAND_CONNECTIONS } from '@/vision/constants';

const props = defineProps<{
  sequences: number[][][];
  frameSize?: number;
}>();

const canvasEl = ref<HTMLCanvasElement | null>(null);
const playing = ref(true);
const progress = ref(0);

const W = 640;
const H = 400;

let raf = 0;
let startedAt = 0;
let currentIndex = -1;

const HAND_FEATURES = 42;
const PRESENCE_OFFSET = 84;
const POSITION_OFFSET = 86;

/** 画布不能直接用 CSS 变量，按当前主题取一次并缓存 */
const themeColors = { theme: '', ink: '#14171a', blue: '#2a5c93' };
function colors() {
  const theme = document.documentElement.dataset.theme ?? 'light';
  if (themeColors.theme !== theme) {
    const cs = getComputedStyle(document.documentElement);
    themeColors.theme = theme;
    themeColors.ink = cs.getPropertyValue('--ink').trim() || themeColors.ink;
    themeColors.blue = cs.getPropertyValue('--blue').trim() || themeColors.blue;
  }
  return themeColors;
}

function handAt(frame: number[], slot: number, cx: number, cy: number, scale: number) {
  const base = slot * HAND_FEATURES;
  const points: Array<[number, number]> = [];
  for (let k = 0; k < 21; k += 1) {
    const x = frame[base + k * 2] ?? 0;
    const y = frame[base + k * 2 + 1] ?? 0;
    points.push([cx + x * scale, cy + y * scale]);
  }
  return points;
}

function draw(frame: number[]) {
  const canvas = canvasEl.value;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, W, H);

  // 肩线示意：让人能看出手的相对高度
  ctx.strokeStyle = 'rgb(var(--ink-rgb) / 0.08)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(W / 2 - 70, H * 0.5);
  ctx.lineTo(W / 2 + 70, H * 0.5);
  ctx.stroke();

  const unit = W * 0.22;

  for (let slot = 0; slot < 2; slot += 1) {
    if (!frame[PRESENCE_OFFSET + slot]) continue;

    const px = frame[POSITION_OFFSET + slot * 2] ?? 0;
    const py = frame[POSITION_OFFSET + slot * 2 + 1] ?? 0;
    const cx = W / 2 - px * unit;
    const cy = H * 0.5 + py * unit;
    const handScale = W * 0.085;

    const points = handAt(frame, slot, cx, cy, handScale);

    ctx.strokeStyle = slot === 0 ? 'rgb(var(--accent-rgb) / 0.9)' : 'rgb(var(--blue-rgb) / 0.85)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (const [a, b] of HAND_CONNECTIONS) {
      const pa = points[a];
      const pb = points[b];
      if (!pa || !pb) continue;
      ctx.moveTo(pa[0], pa[1]);
      ctx.lineTo(pb[0], pb[1]);
    }
    ctx.stroke();

    for (const [x, y] of points) {
      ctx.beginPath();
      ctx.fillStyle = slot === 0 ? colors().ink : colors().blue;
      ctx.arc(x, y, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function loop(now: number) {
  if (!playing.value) return;
  if (!startedAt) startedAt = now;

  const seq = props.sequences[0];
  if (!seq || seq.length === 0) return;

  const stepMs = 90;
  const index = Math.floor((now - startedAt) / stepMs) % seq.length;
  if (index !== currentIndex) {
    currentIndex = index;
    progress.value = (index + 1) / seq.length;
    draw(seq[index]);
  }

  raf = requestAnimationFrame(loop);
}

function start() {
  cancelAnimationFrame(raf);
  startedAt = 0;
  currentIndex = -1;
  playing.value = true;
  raf = requestAnimationFrame(loop);
}

function stop() {
  playing.value = false;
  cancelAnimationFrame(raf);
}

function toggle() {
  if (playing.value) {
    stop();
  } else {
    start();
  }
}

watch(
  () => props.sequences,
  () => {
    if (props.sequences.length > 0) start();
  },
  { deep: false },
);

onMounted(() => {
  if (props.sequences.length > 0) start();
});

onBeforeUnmount(() => cancelAnimationFrame(raf));
</script>

<template>
  <div class="skeleton">
    <canvas ref="canvasEl" :width="W" :height="H" class="canvas"></canvas>

    <div class="hud">
      <span class="badge ok">骨架回放 · 来自你的采集</span>
      <button class="btn sm ghost" @click="toggle">{{ playing ? '暂停' : '播放' }}</button>
    </div>

    <div class="bar"><i :style="{ width: `${Math.round(progress * 100)}%` }"></i></div>
  </div>
</template>

<style scoped>
.skeleton {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 6px 8px 4px;
  width: 100%;
  height: 100%;
  min-height: 0;
}

.canvas {
  flex: 1;
  min-height: 0;
  width: 100%;
  object-fit: contain;
  background: radial-gradient(80% 80% at 50% 40%, rgb(var(--accent-rgb) / 0.07), transparent 70%);
  border-radius: 10px;
}

.hud {
  display: flex;
  align-items: center;
  gap: 8px;
}

.bar {
  width: 70%;
  height: 3px;
  border-radius: 2px;
  background: rgb(var(--ink-rgb) / 0.1);
  overflow: hidden;
}

.bar i {
  display: block;
  height: 100%;
  background: var(--accent);
}
</style>
