<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, watch } from 'vue';
import { HAND_CONNECTIONS, FINGER_TIPS } from '@/vision/constants';

// Illustrative coordinates. The landing page does not request camera access.
const joints = [
  [.500,.952], [.408,.862], [.334,.792], [.286,.726], [.246,.668],
  [.424,.664], [.412,.534], [.405,.446], [.399,.374],
  [.492,.644], [.489,.502], [.486,.404], [.484,.326],
  [.558,.658], [.564,.522], [.568,.432], [.571,.358],
  [.620,.690], [.644,.584], [.657,.506], [.667,.438],
];
const bones = [...HAND_CONNECTIONS, [0, 9], [0, 13]];
const props = defineProps<{ animated: boolean }>();
const canvas = ref<HTMLCanvasElement | null>(null);
let ctx: CanvasRenderingContext2D | null = null;
let width = 0, height = 0, frame = 0;
let targetX = 0, targetY = 0, lookX = 0, lookY = 0;
let visible = true;
let resize: ResizeObserver | undefined, visibility: IntersectionObserver | undefined;
let ink = '', accent = '', tip = '';

function drawHand(time: number, mirrored: boolean) {
  const pen = ctx!;
  const scale = Math.min(width, height) * (mirrored ? .67 : .76);
  const phase = mirrored ? 1.6 : 0;
  const points = joints.map(([x, y], index) => {
    const depth = Math.min(1, (.955 - y) / .7);
    return [
      x + Math.sin(time * .9 + index * .62 + phase) * .007 * (.35 + depth) + lookX * .012 * depth,
      y + Math.cos(time * .7 + index * .41 + phase) * .006 * (.35 + depth) + lookY * .012 * depth,
    ];
  });
  pen.save();
  pen.translate(width * (mirrored ? .73 : .28), height * (mirrored ? .49 : .53));
  pen.scale(mirrored ? -scale : scale, scale);
  pen.translate(-.485, -.6);
  const alpha = mirrored ? .72 : 1;
  pen.globalAlpha = alpha * .12;
  pen.fillStyle = accent;
  pen.beginPath();
  pen.moveTo(.444, .928);
  for (const i of [5, 9, 13, 17]) pen.lineTo(points[i][0], points[i][1]);
  pen.lineTo(.562, .934);
  pen.closePath();
  pen.fill();
  pen.globalAlpha = alpha;
  pen.strokeStyle = ink;
  pen.lineWidth = 1.25 / scale;
  pen.lineCap = 'round';
  pen.beginPath();
  for (const [a, b] of bones) {
    pen.moveTo(points[a][0], points[a][1]);
    pen.lineTo(points[b][0], points[b][1]);
  }
  pen.stroke();
  points.forEach(([x, y], i) => {
    const finger = FINGER_TIPS.indexOf(i);
    pen.beginPath();
    pen.fillStyle = finger < 0 ? ink : tip;
    pen.arc(x, y, finger < 0 ? .0075 : .011, 0, Math.PI * 2);
    pen.fill();
    if (finger >= 0) {
      pen.beginPath();
      pen.strokeStyle = tip;
      pen.lineWidth = .7 / scale;
      pen.globalAlpha = alpha * .35;
      pen.arc(x, y, .020 + .004 * Math.sin(time * 1.6 + finger * 1.1 + phase), 0, Math.PI * 2);
      pen.stroke();
      pen.globalAlpha = alpha;
    }
  });
  pen.restore();
}
function draw(now: number) {
  frame = 0;
  if (!ctx || !width || !height) return;
  const time = props.animated ? now / 1000 : 0;
  lookX = props.animated ? lookX + (targetX - lookX) * .05 : 0;
  lookY = props.animated ? lookY + (targetY - lookY) * .05 : 0;
  ctx.clearRect(0, 0, width, height);
  drawHand(time, false);
  drawHand(time, true);
  if (props.animated && visible && !document.hidden) frame = requestAnimationFrame(draw);
}
function refresh() {
  cancelAnimationFrame(frame);
  draw(performance.now());
}
function sizeCanvas() {
  const el = canvas.value!;
  const rect = el.getBoundingClientRect();
  width = rect.width;
  height = rect.height;
  const ratio = Math.min(devicePixelRatio || 1, 2);
  el.width = Math.round(width * ratio);
  el.height = Math.round(height * ratio);
  ctx?.setTransform(ratio, 0, 0, ratio, 0, 0);
  refresh();
}
function follow(event: PointerEvent) {
  if (event.pointerType !== 'mouse' || !visible || !props.animated) return;
  targetX = event.clientX / innerWidth * 2 - 1;
  targetY = event.clientY / innerHeight * 2 - 1;
}
onMounted(() => {
  const el = canvas.value!;
  ctx = el.getContext('2d');
  const style = getComputedStyle(el);
  ink = style.getPropertyValue('--ink').trim();
  accent = style.getPropertyValue('--accent').trim();
  tip = style.getPropertyValue('--alt').trim();
  sizeCanvas();
  resize = new ResizeObserver(sizeCanvas);
  resize.observe(el);
  visibility = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; refresh(); });
  visibility.observe(el);
  window.addEventListener('pointermove', follow, { passive: true });
  document.addEventListener('visibilitychange', refresh);
});
watch(() => props.animated, refresh);
onBeforeUnmount(() => {
  cancelAnimationFrame(frame);
  resize?.disconnect();
  visibility?.disconnect();
  window.removeEventListener('pointermove', follow);
  document.removeEventListener('visibilitychange', refresh);
});
</script>

<template>
  <figure class="diagram">
    <span class="diagram-tag start">21 关键点 / 双手</span>
    <canvas ref="canvas" role="img" aria-label="双手关键点与运动轨迹示意图"></canvas>
    <span class="diagram-tag feature">16 帧 · 91 维特征</span>
    <span class="diagram-tag threshold">门限随类内离散度自适应</span>
  </figure>
</template>

<style scoped>
.diagram { position: relative; aspect-ratio: 1 / 1.06; overflow: hidden; border: 3px solid var(--ink); box-shadow: 8px 8px var(--ink); background-color: var(--surface); background-image: linear-gradient(var(--line) 1px, transparent 1px), linear-gradient(90deg, var(--line) 1px, transparent 1px); background-size: 44px 44px; }
.diagram canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
.diagram::before { content: ''; position: absolute; inset: 0 0 auto; height: 10%; background: linear-gradient(transparent, rgb(255 221 0 / .16), transparent); animation: scan 16.67s linear infinite; }
@keyframes scan { from { transform: translateY(-100%); } to { transform: translateY(1000%); } }
.diagram-tag { position: absolute; z-index: 1; border: 1px solid var(--line); padding: 4px 8px; background: var(--bg); color: var(--muted); font: 10px/1.5 var(--font-mono); letter-spacing: .08em; }
.start { top: 14px; left: 14px; }
.feature { bottom: 14px; right: 14px; }
.threshold { bottom: 52px; left: 14px; }
@media (max-width: 1080px) { .diagram { width: min(100%, 610px); aspect-ratio: 16 / 10; } }
</style>
